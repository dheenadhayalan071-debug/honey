import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../app.js';

async function withServer(handler) {
  const app = await createApp({ serverless: true });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    await handler(url);
  } finally {
    server.close();
  }
}

test('health and capability map are reachable without config', async () => {
  await withServer(async (url) => {
    const health = await (await fetch(`${url}/api/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.name, 'Honey');

    const config = await (await fetch(`${url}/api/system/config`)).json();
    assert.equal(config.wakeWord, 'honey');
    assert.ok(config.providers.some((p) => p.id === 'openjarvis'));
    assert.equal(config.requiresToken, false);
  });
});

test('POST /api/chat streams deltas and a done frame (demo brain)', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'what time is it' }],
        context: { localTime: '2026-12-05T04:30:00.000Z', timezone: 'Asia/Kolkata' },
        stream: true,
      }),
    });

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') || '', /text\/event-stream/);

    const raw = await response.text();
    const events = raw
      .split('\n\n')
      .map((frame) => frame.trim())
      .filter(Boolean)
      .map((frame) => JSON.parse(frame.replace(/^data:\s*/, '')));

    assert.equal(events[0].type, 'meta');
    assert.ok(events.some((event) => event.type === 'delta'));
    const done = events.find((event) => event.type === 'done');
    assert.ok(done);
    assert.match(done.text, /10:00/);
  });
});

test('a timer intent produces exactly one action frame', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'honey, set a timer for 10 minutes' }],
        stream: true,
      }),
    });
    const raw = await response.text();
    const events = raw
      .split('\n\n')
      .filter((frame) => frame.trim())
      .map((frame) => JSON.parse(frame.replace(/^data:\s*/, '')));
    const timers = events.filter((event) => event.type === 'action' && event.action?.type === 'timer');
    assert.equal(timers.length, 1);
    assert.equal(timers[0].action.seconds, 600);
  });
});

test('non-streaming chat returns JSON with actions', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'set a timer for 2 minutes' }],
        stream: false,
      }),
    });
    const data = await response.json();
    assert.match(data.text, /2 minute/i);
    assert.equal(data.actions[0].seconds, 120);
    assert.equal(data.brain.provider, 'demo');
  });
});

test('a broken provider falls back to the local core instead of failing', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'hello' }],
        brain: { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'nope', model: 'gpt-4o-mini' },
        stream: true,
      }),
    });
    const raw = await response.text();
    assert.match(raw, /"type":"error"/);
    assert.match(raw, /"type":"done"/);
  });
});

test('jarvis proxy refuses unknown routes', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/jarvis/../../etc/passwd`);
    assert.ok([404, 400].includes(response.status));
  });
});

test('digest proxy passes metadata and audio bytes straight through', async () => {
  const audio = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x01, 0x02, 0x03]);
  const upstream = http.createServer((req, res) => {
    if (req.url === '/api/digest') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          text: 'Good morning. Three meetings, one deadline.',
          sections: [{ title: 'Calendar', body: 'Standup at 9' }],
          generated_at: '2026-12-05T06:00:00+00:00',
          model_used: 'qwen3:8b',
          voice_used: 'af_heart',
          audio_available: true,
        }),
      );
      return;
    }
    if (req.url === '/api/digest/audio') {
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(audio.length) });
      res.end(audio);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  try {
    await withServer(async (url) => {
      const headers = { 'X-OpenJarvis-Url': upstreamUrl };

      const metaRes = await fetch(`${url}/api/jarvis/api/digest`, { headers });
      assert.equal(metaRes.status, 200);
      const meta = await metaRes.json();
      assert.equal(meta.audio_available, true);
      assert.match(meta.text, /Good morning/);

      const audioRes = await fetch(`${url}/api/jarvis/api/digest/audio`, { headers });
      assert.equal(audioRes.status, 200);
      assert.match(audioRes.headers.get('content-type') || '', /audio\/mpeg/);
      const bytes = Buffer.from(await audioRes.arrayBuffer());
      assert.equal(bytes.length, audio.length);
      assert.deepEqual(bytes, audio);
    });
  } finally {
    upstream.close();
  }
});

test('digest proxy reports a missing OpenJarvis link clearly', async () => {
  await withServer(async (url) => {
    const res = await fetch(`${url}/api/jarvis/api/digest`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.match(body.error, /No OpenJarvis server configured/);
  });
});

test('jarvis proxy blocks non-allow-listed routes', async () => {
  await withServer(async (url) => {
    const res = await fetch(`${url}/api/jarvis/v1/secrets`, {
      headers: { 'X-OpenJarvis-Url': 'http://127.0.0.1:9' },
    });
    assert.equal(res.status, 404);
  });
});

test('read-only OpenJarvis surfaces are proxied (info, agents, skills, channels)', async () => {
  const upstream = http.createServer((req, res) => {
    const payloads = {
      '/v1/info': { model: 'qwen3:8b', agent: 'orchestrator', engine: 'ollama' },
      '/v1/agents': { registered: [{ key: 'orchestrator', accepts_tools: true }], running: [] },
      '/v1/skills': { skills: [{ name: 'arxiv' }, { name: 'code-explainer' }] },
      '/v1/channels/status': { status: 'connected' },
      '/v1/savings': { total_calls: 12, total_tokens: 4200, monthly_projection: { openai: 4.2 } },
    };
    const body = payloads[req.url];
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  try {
    await withServer(async (url) => {
      const headers = { 'X-OpenJarvis-Url': upstreamUrl };

      const info = await (await fetch(`${url}/api/jarvis/v1/info`, { headers })).json();
      assert.equal(info.engine, 'ollama');

      const agents = await (await fetch(`${url}/api/jarvis/v1/agents`, { headers })).json();
      assert.equal(agents.registered[0].key, 'orchestrator');

      const skills = await (await fetch(`${url}/api/jarvis/v1/skills`, { headers })).json();
      assert.equal(skills.skills.length, 2);

      const channels = await (await fetch(`${url}/api/jarvis/v1/channels/status`, { headers })).json();
      assert.equal(channels.status, 'connected');
    });
  } finally {
    upstream.close();
  }
});

test('mutating OpenJarvis routes are refused even though they exist upstream', async () => {
  await withServer(async (url) => {
    const spoof = { 'X-OpenJarvis-Url': 'http://127.0.0.1:9' };
    for (const path of ['v1/agents', 'v1/managed-agents/x/run', 'v1/skills']) {
      const res = await fetch(`${url}/api/jarvis/${path}`, { method: 'POST', headers: spoof, body: '{}' });
      assert.equal(res.status, 404, `${path} should be blocked`);
    }
    const del = await fetch(`${url}/api/jarvis/v1/agents/abc`, { method: 'DELETE', headers: spoof });
    assert.equal(del.status, 404);
  });
});

test('deep research streams SSE frames through the proxy', async () => {
  const upstream = http.createServer((req, res) => {
    if (req.url !== '/api/research') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(`data: ${JSON.stringify({ type: 'search_call', query: 'solid state batteries' })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'search_result', num_hits: 7, top_titles: ['A', 'B'] })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'synthesis', text: 'Sulphide electrolytes ' })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'synthesis', text: 'are winning.' })}\n\n`);
    res.write(`data: ${JSON.stringify({ type: 'done', sources: ['A', 'B'] })}\n\n`);
    res.end();
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const upstreamUrl = `http://127.0.0.1:${upstream.address().port}`;

  try {
    await withServer(async (url) => {
      const res = await fetch(`${url}/api/jarvis/api/research`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OpenJarvis-Url': upstreamUrl },
        body: JSON.stringify({ query: 'solid state batteries' }),
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
      const raw = await res.text();
      assert.match(raw, /search_call/);
      assert.match(raw, /are winning/);
      assert.match(raw, /"type":"done"/);
    });
  } finally {
    upstream.close();
  }
});

test('a cross-origin browser call is refused', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
    });
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.match(body.error, /Cross-origin/);
  });
});

test('same-origin calls still work', async () => {
  await withServer(async (url) => {
    const response = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: url },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
    });
    assert.equal(response.status, 200);
  });
});

test('a locked server still advertises that it needs a token', async () => {
  const { config } = await import('../config.js');
  const previous = config.accessToken;
  config.accessToken = 'test-token';
  try {
    await withServer(async (url) => {
      const configBody = await (await fetch(`${url}/api/system/config`)).json();
      assert.equal(configBody.requiresToken, true);

      const locked = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
      });
      assert.equal(locked.status, 401);

      const allowed = await fetch(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Honey-Token': 'test-token' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'hello' }] }),
      });
      assert.equal(allowed.status, 200);

      const health = await (await fetch(`${url}/api/health`)).json();
      assert.equal(health.ok, true);
    });
  } finally {
    config.accessToken = previous;
  }
});
