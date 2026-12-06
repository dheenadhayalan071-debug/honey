/**
 * /api/chat — the mouth of Honey.
 *
 * Server-Sent Events out, one small JSON frame per event:
 *   {type:"meta"}      which brain answered, model, timestamp
 *   {type:"delta"}     a token of the spoken reply
 *   {type:"thought"}   reasoning stream (optional, shown collapsed)
 *   {type:"action"}    something the phone should do (timer, note, open, fx)
 *   {type:"error"}     the brain failed; a local answer follows
 *   {type:"done"}      full text + usage
 */
import express from 'express';
import { config } from '../config.js';
import { systemPrompt, detectLocalAction } from '../brain/persona.js';
import { demoReply } from '../brain/demo.js';
import { resolveBrain, streamChat, PROVIDERS } from '../brain/providers.js';
import { saveTurn } from '../store.js';

export const chatRouter = express.Router();

/* ------------------------------------------------------------- rate limit */

const buckets = new Map();
function limited(ip) {
  const now = Date.now();
  const bucket = buckets.get(ip) || { count: 0, reset: now + 60_000 };
  if (now > bucket.reset) {
    bucket.count = 0;
    bucket.reset = now + 60_000;
  }
  bucket.count += 1;
  buckets.set(ip, bucket);
  return bucket.count > config.limits.chatPerMinute;
}

/* ---------------------------------------------------------------- helpers */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cleanMessages(messages = []) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && typeof m === 'object' && typeof m.content === 'string' && m.content.trim())
    .slice(-config.limits.maxMessages)
    .map((m) => ({
      role: ['user', 'assistant', 'system'].includes(m.role) ? m.role : 'user',
      content: String(m.content).slice(0, 8000),
    }));
}

function buildContext(body = {}) {
  const context = body.context && typeof body.context === 'object' ? body.context : {};
  return {
    address: String(context.address || 'sir').slice(0, 24),
    localTime: typeof context.localTime === 'string' ? context.localTime : new Date().toISOString(),
    timezone: typeof context.timezone === 'string' ? context.timezone : '',
    platform: typeof context.platform === 'string' ? context.platform.slice(0, 60) : '',
    network: typeof context.network === 'string' ? context.network.slice(0, 20) : '',
    battery: Number.isFinite(context.battery) ? context.battery : null,
    notes: Array.isArray(context.notes) ? context.notes.slice(-20).map((n) => String(n).slice(0, 240)) : [],
    memory: Array.isArray(context.memory) ? context.memory.slice(-20).map((n) => String(n).slice(0, 240)) : [],
    brain: body.brain?.provider || 'demo',
  };
}

function sse(res) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  return (payload) => {
    if (res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };
}

/** Stream the demo answer word by word so it feels like a real model. */
async function streamDemo(text, send, isClosed) {
  const words = text.match(/\S+\s*/g) || [];
  for (let i = 0; i < words.length; i += 1) {
    if (isClosed()) return;
    send({ type: 'delta', text: words[i] });
    // Batches of 1-2 words read better than per-character streaming.
    if (i % 2 === 1) await sleep(38);
  }
}

/* ------------------------------------------------------------------ route */

chatRouter.post('/', async (req, res) => {
  if (limited(req.ip || 'unknown')) {
    return res.status(429).json({ error: 'Slow down a moment — too many requests.' });
  }

  const body = req.body || {};
  const messages = cleanMessages(body.messages);
  if (!messages.length) return res.status(400).json({ error: 'No messages supplied.' });

  const context = buildContext(body);
  const brain = resolveBrain(body);
  const wantsStream = body.stream !== false;
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';

  // Device-side intents we can execute regardless of which brain answers.
  const localAction = detectLocalAction(lastUser);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.limits.upstreamTimeoutMs);
  // Abort upstream work only when the *response* connection goes away. Listening
  // on `req` fires as soon as the request body is consumed, which killed every
  // real-brain stream before the first token arrived.
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  if (!wantsStream) {
    try {
      let reply;
      if (brain.kind === 'demo') {
        reply = demoReply(lastUser, context);
      } else {
        const result = await streamChat({
          brain,
          messages: withSystem(messages, context),
          signal: controller.signal,
          onDelta: () => {},
        });
        reply = { text: result.text, model: result.model };
      }
      saveTurn({ sessionId: body.sessionId, role: 'user', content: lastUser, brain: brain.provider });
      saveTurn({ sessionId: body.sessionId, role: 'assistant', content: reply.text, brain: brain.provider });
      return res.json({
        text: reply.text,
        actions: [...(localAction ? [localAction] : []), ...(reply.actions || [])],
        fx: reply.fx || null,
        brain: { provider: brain.provider, label: brain.label, model: reply.model || brain.model || null },
      });
    } catch (error) {
      const fallback = demoReply(lastUser, context);
      return res.status(200).json({
        text: fallback.text,
        actions: fallback.actions || [],
        brain: { provider: 'demo', label: 'Honey Core', fallback: true },
        error: error.message,
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  const send = sse(res);
  let closed = false;
  res.on('close', () => {
    closed = true;
  });
  const isClosed = () => closed || res.writableEnded;

  send({
    type: 'meta',
    brain: { provider: brain.provider, label: brain.label, model: brain.model || null, kind: brain.kind },
    at: new Date().toISOString(),
  });

  // A real model can take a while to produce its first token (big model, cold
  // upstream, or a provider queue). Two things keep that from looking like a
  // hang: an SSE comment every 8 s so no proxy sits on the connection, and a
  // status frame the phone can render as "still working".
  const beat = setInterval(() => {
    if (isClosed()) return;
    try {
      res.write(': keepalive\n\n');
    } catch {
      /* connection already gone */
    }
  }, 8000);
  const slowHint = setTimeout(() => {
    if (isClosed() || text) return;
    send({ type: 'status', phase: 'waiting', seconds: 12 });
  }, 12_000);
  const stopBeats = () => {
    clearInterval(beat);
    clearTimeout(slowHint);
  };

  let text = '';
  let usedBrain = brain;

  // A local intent can arrive both from the demo reply and from the trailing
  // localAction check — never let the phone run the same action twice.
  const emitted = new Set();
  const sendAction = (action) => {
    const key = `${action.type}:${action.seconds ?? action.text ?? action.url ?? action.key ?? action.name ?? ''}`;
    if (emitted.has(key)) return;
    emitted.add(key);
    send({ type: 'action', action });
  };

  try {
    if (brain.kind === 'demo') {
      const reply = demoReply(lastUser, context);
      text = reply.text;
      if (reply.fx) sendAction({ type: 'fx', name: reply.fx });
      for (const action of reply.actions || []) sendAction(action);
      await streamDemo(reply.text, send, isClosed);
    } else {
      const ask = (target) =>
        streamChat({
          brain: target,
          messages: withSystem(messages, context),
          signal: controller.signal,
          onDelta: (chunk) => {
            if (!text) stopBeats();
            text += chunk;
            send({ type: 'delta', text: chunk });
          },
          onThought: (chunk) => send({ type: 'thought', text: chunk }),
        });

      let result;
      try {
        result = await ask(brain);
      } catch (error) {
        // A pinned model that answers with nothing (a reasoning model eating its
        // token budget) is worse than the ranked default. Retry once unpinned and
        // say so, instead of asking the user to go and edit a text field.
        if (error?.code === 'empty' && brain.model) {
          send({
            type: 'status',
            phase: 'working',
            note: `${brain.model} answered with no text — retrying on the best ranked model`,
          });
          text = '';
          result = await ask({ ...brain, model: '' });
        } else {
          throw error;
        }
      }
      text = result.text || text;
      // detectModel() may have resolved "auto" — surface the real model.
      if (result.model) usedBrain = { ...brain, model: result.model };
      if (!text.trim()) throw new Error('The brain returned an empty answer.');
    }
  } catch (error) {
    const raw = String(error?.message || 'Unknown failure');
    const message = error?.code === 'upstream' ? raw : `Link failure: ${raw}`;
    send({ type: 'error', message, provider: brain.provider });

    // Never leave the user empty-handed: answer locally, flagged as a fallback.
    usedBrain = { ...brain, provider: 'demo', label: 'Honey Core', model: null };
    const reply = demoReply(lastUser, context);
    const note = '\n\nMeanwhile, from the offline core: ';
    text = note + reply.text;
    for (const action of reply.actions || []) sendAction(action);
    await streamDemo(text, send, isClosed);
  } finally {
    stopBeats();
    clearTimeout(timeout);
  }

  if (localAction) sendAction(localAction);
  send({ type: 'done', text: text.trim(), brain: usedBrain.provider, model: usedBrain.model || null });
  saveTurn({ sessionId: body.sessionId, role: 'user', content: lastUser, brain: usedBrain.provider });
  saveTurn({ sessionId: body.sessionId, role: 'assistant', content: text.trim(), brain: usedBrain.provider });
  if (!res.writableEnded) res.end();
});

function withSystem(messages, context) {
  if (messages[0]?.role === 'system') return messages;
  return [{ role: 'system', content: systemPrompt(context) }, ...messages];
}

chatRouter.get('/providers', (_req, res) => {
  res.json(
    Object.entries(PROVIDERS).map(([id, spec]) => ({
      id,
      label: spec.label,
      hint: spec.hint,
      needsUrl: Boolean(spec.needsUrl),
      defaultUrl: spec.defaultUrl || '',
      defaultModel: spec.defaultModel || '',
      kind: spec.kind,
    })),
  );
});
