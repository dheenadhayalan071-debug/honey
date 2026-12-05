/**
 * /api/jarvis/* — a thin, allow-listed tunnel to your OpenJarvis server.
 *
 * The phone never sees the OpenJarvis API key; Honey Core holds it (or accepts
 * one from the request for self-hosted setups) and forwards the call. Only
 * read-only / assistant endpoints are exposed, so this can't be used as an
 * open proxy.
 */
import express from 'express';
import { Readable } from 'node:stream';
import { config } from '../config.js';

export const jarvisRouter = express.Router();

/**
 * Read-only OpenJarvis routes the HUD may inspect. Anything that mutates
 * server state (spawning agents, killing sessions, editing schedules) stays
 * behind the CLI / the OpenJarvis web UI.
 */
const ALLOWED_GET = [
  /^health$/,
  /^v1\/info$/,
  /^v1\/models$/,
  /^v1\/savings$/,
  /^v1\/recommended-model$/,
  /^v1\/channels(\/status)?$/,
  /^v1\/skills$/,
  /^v1\/agents$/,
  /^v1\/templates$/,
  /^v1\/memory(\/facts)?$/,
  /^v1\/traces$/,
  /^v1\/budget$/,
  /^v1\/approvals\/pending$/,
  /^api\/digest$/,
  /^api\/digest\/(history|schedule|audio)$/,
];

/** Deliberate, user-initiated actions only. */
const ALLOWED_POST = [
  /^v1\/chat\/completions$/,
  /^api\/digest\/generate$/,
  /^api\/research$/,
];

/** These run a whole agent — give them time. */
const LONG_RUNNING = /^(api\/digest\/generate|api\/research)$/;

function targetConfig(req) {
  const headerUrl = typeof req.headers['x-openjarvis-url'] === 'string' ? req.headers['x-openjarvis-url'] : '';
  const headerKey = typeof req.headers['x-openjarvis-key'] === 'string' ? req.headers['x-openjarvis-key'] : '';
  return {
    url: (headerUrl || config.openjarvis.url || '').replace(/\/+$/, ''),
    key: headerKey || config.openjarvis.apiKey || '',
  };
}

jarvisRouter.use(async (req, res) => {
  const path = req.path.replace(/^\/+/, '');
  const readOnly = req.method === 'GET' || req.method === 'HEAD';
  const allowed = readOnly ? ALLOWED_GET : req.method === 'POST' ? ALLOWED_POST : [];
  if (!allowed.some((re) => re.test(path))) {
    return res.status(404).json({
      error: `Unsupported OpenJarvis route: ${req.method} ${path}`,
      hint: 'Honey exposes read-only endpoints plus /api/research and digest generation.',
    });
  }

  const { url, key } = targetConfig(req);
  if (!url) {
    return res.status(503).json({
      error: 'No OpenJarvis server configured.',
      hint: 'Set OPENJARVIS_URL on Honey Core, or send X-OpenJarvis-Url from Settings.',
    });
  }

  const controller = new AbortController();
  const timeoutMs = LONG_RUNNING.test(path) ? 240_000 : config.limits.upstreamTimeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const upstream = await fetch(`${url}/${path}`, {
      method: req.method,
      signal: controller.signal,
      headers: {
        Accept: req.headers.accept || 'application/json',
        ...(req.method !== 'GET' && req.method !== 'HEAD' ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body || {}),
    });

    res.status(upstream.status);
    const type = upstream.headers.get('content-type') || 'application/json';
    res.setHeader('Content-Type', type);
    if (type.includes('text/event-stream')) {
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
    }

    if (upstream.body) Readable.fromWeb(upstream.body).pipe(res);
    else res.end();
  } catch (error) {
    res.status(502).json({
      error: 'Could not reach OpenJarvis.',
      detail: String(error?.message || error),
    });
  } finally {
    clearTimeout(timer);
  }
});
