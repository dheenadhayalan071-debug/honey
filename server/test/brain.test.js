import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { demoReply } from '../brain/demo.js';
import { pickBestModel, resolveBrain, scoreModel, streamChat } from '../brain/providers.js';

const ctx = {
  address: 'sir',
  localTime: '2026-12-05T04:30:00.000Z',
  timezone: 'Asia/Kolkata',
  notes: ['buy arc reactor parts'],
  memory: [],
};

function upstream(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

test('demo core answers the time in the caller timezone', () => {
  const reply = demoReply('what time is it?', ctx);
  assert.match(reply.text, /10:00/);
});

test('demo core does arithmetic', () => {
  assert.match(demoReply("what's 12 times 7", ctx).text, /84/);
  assert.match(demoReply('what is 15% of 240', ctx).text, /36/);
});

test('a spoken wake word does not break intent matching', () => {
  assert.match(demoReply('honey what is 12 times 7', ctx).text, /84/);
  const timer = demoReply('Honey, set a timer for 5 minutes', ctx);
  assert.equal(timer.actions?.[0]?.seconds, 300);
});

test('demo core emits timer actions', () => {
  const reply = demoReply('set a timer for 5 minutes', ctx);
  assert.equal(reply.actions?.[0]?.type, 'timer');
  assert.equal(reply.actions[0].seconds, 300);
});

test('demo core emits note actions and reads notes back', () => {
  const reply = demoReply('note that the suit needs a polish', ctx);
  assert.equal(reply.actions?.[0]?.type, 'note');
  assert.match(reply.actions[0].text, /suit/);
  assert.match(demoReply('what are my notes', ctx).text, /arc reactor parts/);
});

test('demo core admits its limits instead of hallucinating weather', () => {
  assert.match(demoReply('what is the weather tomorrow', ctx).text, /OpenJarvis|live line/i);
});

test('openjarvis brain is resolved from a phone-supplied endpoint', () => {
  const brain = resolveBrain({
    brain: { provider: 'openjarvis', baseUrl: 'https://jarvis.example.com/', apiKey: 'k' },
  });
  assert.equal(brain.kind, 'openai');
  // People paste the bare host; the adapter adds the OpenAI-compatible prefix.
  assert.equal(brain.baseUrl, 'https://jarvis.example.com/v1');
  assert.equal(brain.source, 'phone');
});

test('the /v1 prefix is added once and only when missing', () => {
  const withPrefix = (baseUrl) => resolveBrain({ brain: { provider: 'openjarvis', baseUrl } }).baseUrl;
  assert.equal(withPrefix('https://jarvis.example.com'), 'https://jarvis.example.com/v1');
  assert.equal(withPrefix('https://jarvis.example.com/v1'), 'https://jarvis.example.com/v1');
  assert.equal(withPrefix('https://jarvis.example.com/v1/'), 'https://jarvis.example.com/v1');
  assert.equal(withPrefix('http://localhost:8123'), 'http://localhost:8123/v1');
  // Anthropic keeps its own pathing.
  assert.equal(
    resolveBrain({ brain: { provider: 'anthropic', baseUrl: 'https://api.anthropic.com' } }).baseUrl,
    'https://api.anthropic.com',
  );
});

test('an empty /models list falls back to /v1/info before failing', async () => {
  const seenPaths = [];
  const { server, url } = await upstream((req, res) => {
    seenPaths.push(req.url);
    if (req.url === '/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [] })); // cloud engines do this
      return;
    }
    if (req.url === '/info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ model: 'gpt-4o-mini', agent: 'orchestrator', engine: 'cloud' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Online.' } }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });

  try {
    const result = await streamChat({
      brain: { provider: 'openjarvis', kind: 'openai', label: 'OpenJarvis', baseUrl: url, apiKey: '', model: '' },
      messages: [{ role: 'user', content: 'status' }],
      signal: new AbortController().signal,
      onDelta: () => {},
    });
    assert.equal(result.text, 'Online.');
    assert.equal(result.model, 'gpt-4o-mini');
    assert.deepEqual(seenPaths, ['/models', '/info', '/chat/completions']);
  } finally {
    server.close();
  }
});

test('streaming chat consumes OpenAI-style SSE (OpenJarvis contract)', async () => {
  let seenAuth = '';
  const seenPaths = [];
  const { server, url } = await upstream((req, res) => {
    seenAuth = req.headers.authorization || '';
    seenPaths.push(req.url);
    if (req.url === '/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'qwen3:8b' }] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'All systems' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: ' nominal.' } }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });

  try {
    let streamed = '';
    const result = await streamChat({
      brain: {
        provider: 'openjarvis',
        kind: 'openai',
        label: 'OpenJarvis',
        baseUrl: url,
        apiKey: 'secret-key',
        model: '',
        temperature: 0.5,
      },
      messages: [
        { role: 'system', content: 'you are honey' },
        { role: 'user', content: 'status' },
      ],
      signal: new AbortController().signal,
      onDelta: (chunk) => {
        streamed += chunk;
      },
    });

    assert.equal(streamed, 'All systems nominal.');
    assert.equal(result.text, 'All systems nominal.');
    assert.equal(result.model, 'qwen3:8b');
    assert.ok(seenPaths.includes('/models'), 'model list is auto-detected');
    assert.ok(seenPaths.includes('/chat/completions'));
    assert.equal(seenAuth, 'Bearer secret-key');
  } finally {
    server.close();
  }
});

test('brain errors surface as friendly messages', async () => {
  const { server, url } = await upstream((_req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ detail: 'Invalid API key' }));
  });
  try {
    await assert.rejects(
      streamChat({
        brain: { provider: 'openai', kind: 'openai', label: 'OpenAI', baseUrl: url, apiKey: 'bad', model: 'gpt-4o-mini' },
        messages: [{ role: 'user', content: 'hi' }],
        signal: new AbortController().signal,
        onDelta: () => {},
      }),
      /rejected the key/i,
    );
  } finally {
    server.close();
  }
});

test('auto model selection prefers the strongest model on offer', () => {
  assert.equal(pickBestModel(['qwen3:8b', 'llama3.2:1b']), 'qwen3:8b');
  assert.equal(pickBestModel(['gpt-4o-mini', 'gpt-4o']), 'gpt-4o');
  assert.equal(pickBestModel(['gpt-4o', 'gpt-4o-mini', 'gpt-5']), 'gpt-5');
  assert.equal(pickBestModel(['claude-sonnet-4-5', 'gpt-4o']), 'claude-sonnet-4-5');
  assert.equal(pickBestModel(['qwen3.5:4b', 'llama3.1:8b']), 'llama3.1:8b');
  assert.equal(pickBestModel(['deepseek-r1:70b', 'llama3.1:8b']), 'deepseek-r1:70b');
});

test('auto model selection ignores non-chat models and degrades safely', () => {
  assert.equal(pickBestModel(['text-embedding-3-small', 'qwen3:8b']), 'qwen3:8b');
  assert.equal(pickBestModel(['text-embedding-3-small', 'whisper-1']), null);
  assert.equal(pickBestModel([]), null);
  assert.equal(scoreModel('text-embedding-3-small'), -Infinity);
  // unknown-but-plausible names still rank above nothing
  assert.ok(scoreModel('acme-7b-chat') > 0);
});
