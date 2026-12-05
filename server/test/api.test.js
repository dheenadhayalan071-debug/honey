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
