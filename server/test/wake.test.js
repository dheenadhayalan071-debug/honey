import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Socket-level wake-word tests. They import the browser module directly; Node
 * strips the type annotations, and if a future runtime cannot, the test skips
 * rather than failing the suite for a toolchain reason.
 */
let wake;
try {
  wake = await import('../../web/src/lib/wake.ts');
} catch {
  wake = null;
}

test('the wake word only matches as a whole word', (t) => {
  if (!wake) return t.skip('this Node cannot import TypeScript modules');
  const { wakeIndex } = wake;

  assert.equal(wakeIndex('hey honey', 'honey'), 4);
  assert.equal(wakeIndex('honey', 'honey'), 0);
  assert.equal(wakeIndex("Honey, what's the time?", 'honey'), 0);

  // The phantom wake-ups: Chrome hears room noise and returns these.
  assert.equal(wakeIndex('money for nothing', 'honey'), -1);
  assert.equal(wakeIndex('honeysuckle lane', 'honey'), -1);
  assert.equal(wakeIndex('honeys', 'honey'), -1);
  assert.equal(wakeIndex('', 'honey'), -1);
});

test('the command keeps everything after the wake word', (t) => {
  if (!wake) return t.skip('this Node cannot import TypeScript modules');
  const { stripWakeWord } = wake;

  assert.equal(stripWakeWord('honey set a timer for five minutes', 'honey'), 'set a timer for five minutes');
  assert.equal(stripWakeWord('hey honey, what is the time', 'honey'), 'what is the time');
  assert.equal(stripWakeWord('honey', 'honey'), '');
  assert.equal(stripWakeWord('just talking', 'honey'), 'just talking');
});
