import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/**
 * The HUD's command deck claims to cover the whole documented OpenJarvis
 * surface. These tests keep that claim honest: the eight built-in agents, the
 * preset families and the skills workflow must exist in the app catalogue and
 * in the docs, and they must agree with each other.
 */

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, 'utf8');

const AGENT_KEYS = [
  'morning_digest',
  'deep_research',
  'monitor_operative',
  'orchestrator',
  'native_react',
  'operative',
  'native_openhands',
  'simple',
];

const PRESETS = [
  'morning-digest-mac',
  'morning-digest-linux',
  'morning-digest-minimal',
  'deep-research',
  'code-assistant',
  'scheduled-monitor',
  'chat-simple',
];

const SKILL_COMMANDS = [
  'jarvis skill install hermes:arxiv',
  'jarvis sync hermes --category research',
  'jarvis optimize skills --policy dspy',
  'jarvis bench skills --max-samples 5 --seeds 42',
];

test('the deck catalogue lists all eight built-in agents with modes', () => {
  const source = read('web/src/lib/agents.ts');
  for (const key of AGENT_KEYS) assert.match(source, new RegExp(`key: '${key}'`), `${key} missing from catalogue`);
  const modes = source.match(/mode: '(On-demand|Scheduled|Continuous)'/g) || [];
  assert.equal(modes.length, 8, 'every agent needs a mode');
  assert.match(source, /mode: 'Scheduled'/);
  assert.match(source, /mode: 'Continuous'/);
});

test('presets and the skills workflow are in the catalogue', () => {
  const source = read('web/src/lib/agents.ts');
  for (const preset of PRESETS) assert.ok(source.includes(preset), `${preset} missing`);
  for (const command of SKILL_COMMANDS) assert.ok(source.includes(command), `${command} missing`);
  assert.ok(source.includes('agentskills.io'));
});

test('README documents the same agents, presets and skill commands', () => {
  const readme = read('README.md');
  for (const key of AGENT_KEYS) assert.ok(readme.includes(key), `README is missing agent ${key}`);
  for (const preset of PRESETS) assert.ok(readme.includes(preset), `README is missing preset ${preset}`);
  for (const command of SKILL_COMMANDS) assert.ok(readme.includes(command), `README is missing ${command}`);
});

test('the dedicated OpenJarvis doc exists and mirrors the surface', () => {
  const doc = read('docs/openjarvis.md');
  for (const key of AGENT_KEYS) assert.ok(doc.includes(key), `docs/openjarvis.md is missing ${key}`);
  assert.ok(doc.includes('/v1/skills'));
  assert.ok(doc.includes('/api/research'));
  assert.ok(doc.includes('install.sh'));
  assert.ok(doc.includes('install.ps1'));
});
