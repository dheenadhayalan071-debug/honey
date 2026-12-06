import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { demoReply } from '../brain/demo.js';
import { execFileSync } from 'node:child_process';
import { attributionHeaders, diagnoseBrain, pickBestModel, resolveBrain, scoreModel, streamChat, testBrain } from '../brain/providers.js';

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

test('an OpenRouter catalogue ranks on a voice budget, not on the invoice', () => {
  const catalogue = [
    'openai/text-embedding-3-large',
    'openai/gpt-4o-audio-preview',
    'openai/gpt-5-image',
    'anthropic/claude-opus-4.5',
    'anthropic/claude-sonnet-4.5',
    'google/gemini-3-pro-preview',
    'x-ai/grok-4',
    'meta-llama/llama-3.3-70b-instruct',
  ].map((id) => ({ id }));
  const picked = pickBestModel(catalogue);
  assert.equal(picked, 'anthropic/claude-sonnet-4.5');
  assert.equal(scoreModel('openai/gpt-5-image'), -Infinity);
  assert.equal(scoreModel('openai/gpt-4o-audio-preview'), -Infinity);
  // premium and preview tiers stay selectable, they just lose the auto race
  assert.ok(scoreModel('anthropic/claude-opus-4.5') < scoreModel('anthropic/claude-sonnet-4.5'));
  assert.ok(scoreModel('google/gemini-3-pro-preview') <= scoreModel('google/gemini-2.5-pro'));
  // the free variant of one model never shadows the steady paid entry
  assert.ok(scoreModel('anthropic/claude-3.5-sonnet:free') < scoreModel('anthropic/claude-3.5-sonnet'));
});

test('OpenRouter requests identify Honey on every path, and link names the model', async () => {
  const seen = [];
  const catalogue = ['anthropic/claude-opus-4.5', 'anthropic/claude-sonnet-4.5'];
  const { server, url } = await upstream((req, res) => {
    seen.push({ path: req.url, headers: req.headers });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url.endsWith('/models')) {
      res.end(JSON.stringify({ data: catalogue.map((id) => ({ id })) }));
      return;
    }
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong' } }] }));
  });
  try {
    const brain = resolveBrain({
      brain: { provider: 'openrouter', apiKey: 'sk-or-test', baseUrl: url },
    });
    const result = await testBrain(brain);
    assert.equal(result.ok, true);
    assert.equal(result.model, 'anthropic/claude-sonnet-4.5');
    assert.equal(result.provider, 'openrouter');
    const chat = seen.find((entry) => entry.path.endsWith('/chat/completions'));
    assert.equal(chat.headers['http-referer'], 'https://honey-pi-nine.vercel.app');
    assert.equal(chat.headers['x-title'], 'Honey');
    assert.equal(chat.headers.authorization, 'Bearer sk-or-test');
    assert.deepEqual(attributionHeaders({ provider: 'openai' }), {});
  } finally {
    server.close();
  }
});

test('a linked anthropic brain still reports the model it answered on', async () => {
  const { server, url } = await upstream((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'text', text: 'pong' }] }));
  });
  try {
    const brain = resolveBrain({ brain: { provider: 'anthropic', apiKey: 'sk-ant-test', baseUrl: url } });
    const result = await testBrain(brain);
    assert.equal(result.ok, true);
    assert.equal(result.model, brain.model || 'claude-sonnet-4-5');
    assert.ok(result.model, 'the link names a model even when the field is blank');
  } finally {
    server.close();
  }
});

test('one provider key in the environment is a complete brain', () => {
  const root = new URL('../..', import.meta.url).pathname;
  const read = (env) =>
    JSON.parse(
      execFileSync(process.execPath, ['-e', "import('./server/config.js').then(m=>console.log(JSON.stringify(m.config.brain)))"], {
        cwd: root,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          OPENROUTER_API_KEY: '',
          OPENAI_API_KEY: '',
          GROQ_API_KEY: '',
          ANTHROPIC_API_KEY: '',
          GEMINI_API_KEY: '',
          GOOGLE_API_KEY: '',
          OPENJARVIS_URL: '',
          HONEY_PROVIDER: '',
          HONEY_API_KEY: '',
          HONEY_MODEL: '',
          ...env,
        },
      }).toString(),
    );

  const inferred = read({ OPENROUTER_API_KEY: 'sk-or-env', OPENROUTER_MODEL: 'anthropic/claude-sonnet-4.5' });
  assert.equal(inferred.provider, 'openrouter');
  assert.equal(inferred.apiKey, 'sk-or-env');
  assert.equal(inferred.model, 'anthropic/claude-sonnet-4.5');
  assert.equal(inferred.keySource, 'OPENROUTER_API_KEY');

  // an explicit HONEY_* triple always wins over whatever else is lying around
  const explicit = read({ HONEY_PROVIDER: 'groq', HONEY_API_KEY: 'gsk_explicit', OPENROUTER_API_KEY: 'sk-or-env' });
  assert.equal(explicit.provider, 'groq');
  assert.equal(explicit.apiKey, 'gsk_explicit');
  assert.equal(explicit.keySource, 'HONEY_API_KEY');

  assert.equal(read({}).provider, '', 'no key means no brain');
});

test('a CRLF-framed SSE stream still yields tokens', async () => {
  const { server, url } = await upstream((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello' } }] })}\r\n\r\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: ' there' }, finish_reason: 'stop' }] })}\r\n\r\n`);
    res.end('data: [DONE]\r\n\r\n');
  });
  try {
    const brain = resolveBrain({ brain: { provider: 'openrouter', apiKey: 'k', baseUrl: url, model: 'anthropic/claude-sonnet-4.5' } });
    const out = await streamChat({ brain, messages: [{ role: 'user', content: 'hi' }], onDelta: () => {} });
    assert.equal(out.text, 'Hello there');
  } finally {
    server.close();
  }
});

test('a stream with no content falls back to a plain completion', async () => {
  // Some upstreams 200 with reasoning-only frames and no content — exactly the
  // "the brain returned an empty answer" complaint.
  const { server, url } = await upstream((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const streamed = JSON.parse(body || '{}').stream !== false;
      if (streamed) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'thinking…' } }] })}\n\n`);
        res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'ready' }, finish_reason: 'stop' }] }));
    });
  });
  try {
    const brain = resolveBrain({ brain: { provider: 'openrouter', apiKey: 'k', baseUrl: url, model: 'openai/gpt-5' } });
    const out = await streamChat({ brain, messages: [{ role: 'user', content: 'hi' }], onDelta: () => {} });
    assert.equal(out.text, 'ready');
    assert.equal(out.retried, true);
  } finally {
    server.close();
  }
});

test('an empty answer names the model and the finish reason', async () => {
  const { server, url } = await upstream((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (JSON.parse(body || '{}').stream !== false) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }));
    });
  });
  try {
    const brain = resolveBrain({ brain: { provider: 'openrouter', apiKey: 'k', baseUrl: url, model: 'openai/gpt-5' } });
    await assert.rejects(
      () => streamChat({ brain, messages: [{ role: 'user', content: 'hi' }], onDelta: () => {} }),
      (error) => {
        assert.match(error.message, /no text/);
        assert.match(error.message, /openai\/gpt-5/);
        assert.match(error.message, /length/);
        return true;
      },
    );
  } finally {
    server.close();
  }
});

test('diagnostics report every probe with its raw answer', async () => {
  const { server, url } = await upstream((req, res) => {
    if (req.url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'anthropic/claude-sonnet-4.5' }, { id: 'openai/text-embedding-3-large' }] }));
    }
    if (req.url.endsWith('/key')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: { limit: 10, usage: 0.4, is_free_tier: false } }));
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (JSON.parse(body || '{}').stream !== false) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ready' } }] })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'ready' }, finish_reason: 'stop' }] }));
    });
  });
  try {
    const brain = resolveBrain({ brain: { provider: 'openrouter', apiKey: 'k', baseUrl: url } });
    const report = await diagnoseBrain(brain);
    const names = report.steps.map((step) => step.name);
    assert.deepEqual(names, ['endpoint', 'catalogue', 'credits', 'model', 'completion', 'stream']);
    assert.equal(report.ok, true);
    assert.match(report.steps.find((s) => s.name === 'credits').detail, /limit 10/);
    assert.equal(report.model, 'anthropic/claude-sonnet-4.5');
  } finally {
    server.close();
  }
});
