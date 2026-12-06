import test from 'node:test';
import assert from 'node:assert/strict';

const endpoint = await import('../../web/src/lib/endpoint.ts');
const { shouldCommit, mergeTranscript, ENDPOINT } = endpoint;

test('an early final does not truncate the sentence', () => {
  // Chrome finalised "wh" while the person was still saying "who are you".
  let state = mergeTranscript('', 'wh', '');
  assert.equal(state.text, 'wh');
  state = mergeTranscript(state.finals, '', 'o are you');
  assert.equal(state.text, 'wh o are you');
  state = mergeTranscript(state.finals, 'o are you', '');
  assert.equal(state.text, 'wh o are you');
});

test('a re-delivered final is not doubled', () => {
  const first = mergeTranscript('', 'who are you', '');
  const again = mergeTranscript(first.finals, 'who are you', '');
  assert.equal(again.text, 'who are you');
});

test('interim is replaced, never appended twice', () => {
  const a = mergeTranscript('hello', '', 'ther');
  const b = mergeTranscript(a.finals, '', 'there');
  assert.equal(b.text, 'hello there');
});

test('nothing is committed while the room is still noisy', () => {
  const talking = shouldCommit({ stable: 900, quiet: 40, gated: true, waited: 2000 });
  assert.equal(talking, false);
});

test('a finished sentence in a quiet room commits', () => {
  const done = shouldCommit({ stable: 600, quiet: 900, gated: true, waited: 2400 });
  assert.equal(done, true);
});

test('mid-sentence pauses are not an ending', () => {
  assert.equal(shouldCommit({ stable: 500, quiet: 700, gated: false, waited: 900 }), false);
  assert.equal(shouldCommit({ stable: 600, quiet: 700, gated: true, waited: 1500 }), false);
});

test('without an energy gate a longer silence is required', () => {
  assert.equal(shouldCommit({ stable: 900, quiet: Infinity, gated: false, waited: 1500 }), false);
  assert.equal(shouldCommit({ stable: ENDPOINT.ungatedStable + 50, quiet: Infinity, gated: false, waited: 2000 }), true);
});

test('a noisy room cannot hold a sentence forever', () => {
  assert.equal(shouldCommit({ stable: 10, quiet: 10, gated: true, waited: ENDPOINT.cap + 100 }), true);
});
