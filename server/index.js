#!/usr/bin/env node
import 'dotenv/config';
import { createApp } from './app.js';
import { config } from './config.js';

const dev = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';

const app = await createApp({ dev });

app.listen(port, host, () => {
  const brain = config.hasServerBrain ? config.brain.provider : 'demo (offline core)';
  const lines = [
    '',
    '  ╔══════════════════════════════════════════╗',
    '  ║   H O N E Y   //   C O R E   O N L I N E ║',
    '  ╚══════════════════════════════════════════╝',
    '',
    `   mode      ${dev ? 'development (vite)' : 'production'}`,
    `   listening http://${host}:${port}`,
    `   brain     ${brain}`,
    `   wake word "${config.wakeWord}"`,
    `   openjarvis ${config.openjarvis.url || 'not linked'}`,
    `   sync      ${config.supabase.url ? 'supabase' : 'local only'}`,
    '',
  ];
  console.log(lines.join('\n'));
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n  Honey: ${signal} received. Standing down.`);
    process.exit(0);
  });
}
