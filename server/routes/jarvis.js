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

const ALLOWED = [
  /^health$/,
  /^v1\/info$/,
  /^v1\/models$/,
  /^v1\/savings$/,
  /^v1\/chat\/completions$/,
  /^v1\/channels(\/status)?$/,
  /^api\/digest$/,
  /^api\/digest\/(generate|history|schedule|audio)$/,
  /^api\/research$/,
  /^api\/approvals\/pending$/,
];

/** Digest generation runs the whole morning_digest agent — give it time. */
const LONG_RUNNING = /^api\/digest\/generate$/;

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
  if (!ALLOWED.some((re) => re.test(path))) {
    return res.status(404).json({ error: `Unsupported OpenJarvis route: ${path}` });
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
