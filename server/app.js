import express from 'express';
import cors from 'cors';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { chatRouter } from './routes/chat.js';
import { systemRouter } from './routes/system.js';
import { jarvisRouter } from './routes/jarvis.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, '../web');
const distRoot = path.join(webRoot, 'dist');

/**
 * Build the Honey Core HTTP app.
 * dev       -> Vite in middleware mode (single port, live preview friendly)
 * serverless-> no static serving (Vercel handles it)
 */
export async function createApp({ dev = false, serverless = false } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Same-origin by default (the PWA is served from this server). Native
  // wrappers or split deployments opt in with HONEY_CORS_ORIGINS.
  app.use(
    cors({
      origin: config.corsOrigins.length ? config.corsOrigins : false,
      methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Honey-Token', 'X-OpenJarvis-Url', 'X-OpenJarvis-Key', 'Authorization'],
      maxAge: 600,
    }),
  );

  app.use(
    compression({
      // Never buffer a token stream.
      filter: (req, res) => {
        const type = String(res.getHeader('Content-Type') || '');
        if (type.includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    }),
  );

  app.use(express.json({ limit: `${config.limits.maxBodyKb}kb` }));

  // Shallow liveness probe, plus the one thing you actually check after setting
  // an env var: which brain the deployment is running on.
  app.get('/api/health', (_req, res) =>
    res.json({
      ok: true,
      name: config.name,
      version: config.version,
      brain: config.hasServerBrain ? config.brain.provider : 'demo',
      model: config.hasServerBrain ? config.brain.model || 'auto' : null,
      keySource: config.hasServerBrain ? config.brain.keySource || '' : '',
    }),
  );

  // Optional shared secret so a cloud deployment isn't wide open.
  app.use('/api', (req, res, next) => {
    if (!config.accessToken) return next();
    // The client has to be able to ask "does this server want a token?" before
    // it has one, otherwise the app boots blind on a fresh device.
    if (req.path === '/health' || req.path === '/config' || req.path === '/system/config') return next();
    const presented = req.get('x-honey-token') || (typeof req.query.token === 'string' ? req.query.token : '');
    if (presented && presented === config.accessToken) return next();
    return res.status(401).json({ error: 'Locked. Add your access token in Honey settings.' });
  });

  /**
   * Two cheap guards so an open deployment is not a free tap on somebody's API
   * key. Neither needs configuration:
   *  · a browser POST that comes from another site is refused (the PWA sends
   *    the same Origin it is served from; curl sends none and is allowed);
   *  · a per-IP budget stops a loop from spending the key.
   */
  const BUDGET = { windowMs: 60_000, max: 40 };
  const hits = new Map();
  const sameOrigin = (req) => {
    const origin = req.get('origin');
    if (!origin) return true; // native app, curl, same-origin GET without header
    try {
      return new URL(origin).host === req.get('host');
    } catch {
      return false;
    }
  };

  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.path === '/health') return next();
    if (!sameOrigin(req)) {
      return res.status(403).json({ error: 'Cross-origin calls are not allowed. Add HONEY_CORS_ORIGINS to permit them.' });
    }
    if (config.accessToken) return next(); // authenticated below/above; no budget needed
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(key);
    if (!record || now - record.start > BUDGET.windowMs) {
      hits.set(key, { start: now, count: 1 });
      if (hits.size > 5000) hits.clear();
      return next();
    }
    record.count += 1;
    if (record.count > BUDGET.max) {
      res.set('Retry-After', String(Math.ceil((record.start + BUDGET.windowMs - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Slow down.' });
    }
    return next();
  });

  app.use('/api/chat', chatRouter);
  app.use('/api/system', systemRouter);
  app.use('/api/jarvis', jarvisRouter);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route' }));

  if (serverless) return app;

  if (dev) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root: webRoot,
      configFile: path.resolve(here, '../vite.config.ts'),
      server: { middlewareMode: true, hmr: false, allowedHosts: true },
      appType: 'custom',
    });
    app.use(vite.middlewares);
    app.use(async (req, res, next) => {
      if (req.method !== 'GET') return next();
      try {
        const template = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set('Content-Type', 'text/html').end(html);
      } catch (error) {
        vite.ssrFixStacktrace?.(error);
        next(error);
      }
    });
    return app;
  }

  if (fs.existsSync(distRoot)) {
    app.use(
      express.static(distRoot, {
        index: false,
        setHeaders: (res, filePath) => {
          if (/index\.html$|sw\.js$|manifest\.webmanifest$/.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (/\/assets\//.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (_req, res) => res.sendFile(path.join(distRoot, 'index.html')));
  } else {
    app.get('*', (_req, res) =>
      res
        .status(200)
        .type('html')
        .send('<pre style="font:14px monospace;padding:2rem;color:#8ef">Honey Core is running.\n\nNo build yet — run `npm run dev` for the live app, or `npm run build && npm start`.</pre>'),
    );
  }

  app.use((error, _req, res, _next) => {
    const status = error?.status || 500;
    res.status(status).json({ error: error?.expose ? error.message : 'Internal error' });
  });

  return app;
}
