import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

/**
 * "Connect OpenJarvis" is a documented promise, so it gets tests: the env-only
 * configuration path, the doctor script, and the guide that explains both.
 */

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${root}${path}`, 'utf8');

const probeConfig = (env) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', "import('./server/config.js').then(m => console.log(JSON.stringify({provider: m.config.brain.provider, hasBrain: m.config.hasServerBrain, url: m.config.openjarvis.url, model: m.config.brain.model})))"],
      { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' },
    ).trim(),
  );

test('OPENJARVIS_URL alone makes OpenJarvis the server brain', () => {
  const linked = probeConfig({
    OPENJARVIS_URL: 'https://jarvis.example.com/',
    OPENJARVIS_MODEL: 'qwen3:8b',
    HONEY_PROVIDER: '',
    HONEY_API_KEY: '',
  });
  assert.equal(linked.provider, 'openjarvis');
  assert.equal(linked.hasBrain, true);
  assert.equal(linked.url, 'https://jarvis.example.com');
  assert.equal(linked.model, 'qwen3:8b');
});

test('without a URL the server stays on the offline core', () => {
  const bare = probeConfig({ OPENJARVIS_URL: '', HONEY_PROVIDER: '', HONEY_API_KEY: '' });
  assert.equal(bare.provider, '');
  assert.equal(bare.hasBrain, false);
});

test('the doctor script is executable and syntactically valid', () => {
  const path = `${root}scripts/doctor.sh`;
  const mode = statSync(path).mode;
  assert.ok(mode & 0o111, 'doctor.sh must be executable');
  execFileSync('bash', ['-n', path]); // throws on syntax errors
  const source = read('scripts/doctor.sh');
  for (const check of ['api/health', 'api/system/config', 'v1/info', 'v1/agents', 'api/digest', 'api/research']) {
    assert.ok(source.includes(check), `doctor should check ${check}`);
  }
});

test('npm run doctor is wired up', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts.doctor, 'bash scripts/doctor.sh');
});

test('docs/CONNECT.md covers hosting, linking, keys and failures', () => {
  const doc = read('docs/CONNECT.md');
  for (const needle of [
    'OPENJARVIS_URL',
    'OPENJARVIS_API_KEY',
    'jarvis auth create-key',
    'install.sh',
    'scripts/doctor.sh',
    'Troubleshooting',
    'OPENJARVIS_MODEL',
  ]) {
    assert.ok(doc.includes(needle), `CONNECT.md is missing ${needle}`);
  }
  // The README must point at it, otherwise nobody finds the guide.
  assert.ok(read('README.md').includes('docs/CONNECT.md'));
});
