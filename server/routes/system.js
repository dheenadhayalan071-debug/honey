/**
 * /api/system — health, capabilities, brain testing and history sync.
 */
import express from 'express';
import { config } from '../config.js';
import { PROVIDERS, diagnoseBrain, resolveBrain, testBrain } from '../brain/providers.js';
import { loadHistory, clearHistory, syncEnabled } from '../store.js';

export const systemRouter = express.Router();

const started = Date.now();

systemRouter.get('/health', (_req, res) => {
  res.json({
    ok: true,
    name: config.name,
    version: config.version,
    uptimeSeconds: Math.round((Date.now() - started) / 1000),
    brain: config.hasServerBrain ? config.brain.provider : 'demo',
  });
});

/** Public capability map. Never contains keys or internal URLs. */
systemRouter.get('/config', (_req, res) => {
  res.json({
    name: config.name,
    version: config.version,
    wakeWord: config.wakeWord,
    demo: config.demo.enabled,
    serverBrain: config.hasServerBrain
      ? {
          available: true,
          provider: config.brain.provider,
          model: config.brain.model || 'auto',
          keySource: config.brain.keySource || '',
          temperature: config.brain.temperature,
        }
      : { available: false },
    openjarvis: {
      configured: Boolean(config.openjarvis.url),
      model: config.openjarvis.model || 'auto',
    },
    skills: { declared: config.skills },
    sync: syncEnabled,
    requiresToken: Boolean(config.accessToken),
    providers: Object.entries(PROVIDERS).map(([id, spec]) => ({
      id,
      label: spec.label,
      hint: spec.hint,
      needsUrl: Boolean(spec.needsUrl),
      defaultUrl: spec.defaultUrl || '',
      defaultModel: spec.defaultModel || '',
      kind: spec.kind,
    })),
  });
});

/** Verify a brain before the user commits to it in Settings. */
systemRouter.post('/brain/test', async (req, res) => {
  const brain = resolveBrain({ brain: req.body || {} });
  try {
    const result = await testBrain(brain);
    res.json({ ...result, provider: brain.provider });
  } catch (error) {
    res.status(200).json({
      ok: false,
      provider: brain.provider,
      detail: error.message || 'Could not reach that brain.',
      hint: error.detail || '',
    });
  }
});

/** Why is it not answering? Four probes with the raw upstream answers. */
systemRouter.post('/brain/diagnose', async (req, res) => {
  const brain = resolveBrain({ brain: req.body || {} });
  try {
    res.json(await diagnoseBrain(brain));
  } catch (error) {
    res.status(200).json({
      ok: false,
      provider: brain.provider,
      model: brain.model || null,
      ms: 0,
      steps: [{ name: 'probe', ok: false, detail: error.message || 'Diagnostics failed.' }],
    });
  }
});

systemRouter.get('/history', async (req, res) => {
  const sessionId = String(req.query.sessionId || '').slice(0, 80);
  if (!sessionId) return res.status(400).json({ error: 'sessionId required' });
  const rows = await loadHistory(sessionId, Number(req.query.limit) || 60);
  res.json({ enabled: syncEnabled, messages: rows });
});

systemRouter.delete('/history', async (req, res) => {
  const sessionId = String(req.query.sessionId || '').slice(0, 80);
  if (!sessionId) return res.status(400).json({ error: 'sessionId required' });
  res.json({ ok: await clearHistory(sessionId), enabled: syncEnabled });
});
