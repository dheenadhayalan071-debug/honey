import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../..', import.meta.url));
const tsc = path.join(root, 'node_modules/typescript/bin/tsc');

/**
 * The TS2835 / TS17004 wall ("relative import paths need explicit file
 * extensions", "cannot use JSX unless the '--jsx' flag is provided") is what
 * TypeScript's Node16 defaults produce. Every one of those errors is a missing
 * project file, not a bad import. So instead of trusting that the config stays
 * right, assert the options tsc actually resolves.
 */
test('the root project type-checks the web app with bundler resolution and JSX', () => {
  const raw = execFileSync(
    process.execPath,
    [tsc, '--showConfig', '-p', 'tsconfig.json'],
    { cwd: root },
  ).toString();

  const { compilerOptions: options, files } = JSON.parse(raw);

  assert.equal(
    String(options.moduleResolution).toLowerCase(),
    'bundler',
    'moduleResolution must not fall back to node16/nodenext',
  );
  assert.equal(String(options.module).toUpperCase(), 'ESNEXT');
  assert.equal(String(options.jsx).toLowerCase(), 'react-jsx', 'JSX must be enabled for .tsx imports');
  assert.equal(options.noEmit, true);

  assert.ok(files.some((file) => file.endsWith('/web/src/main.tsx')), 'web entry must be in the project');
  assert.ok(
    files.every((file) => !file.includes('/mobile/')),
    'the Expo app is type-checked by its own tsconfig',
  );
  assert.ok(
    files.every((file) => !file.includes('node_modules')),
    'dependencies must stay out of the project',
  );
});
