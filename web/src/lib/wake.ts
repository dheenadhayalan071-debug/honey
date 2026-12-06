/**
 * Wake-word matching, kept pure so it can be tested without a browser.
 *
 * Chrome's recogniser emits whatever it thinks it heard — "money", "honeywell",
 * "honeysuckle" for room noise. A substring test (`text.includes('honey')`)
 * matches all of them, which is why the assistant used to wake up on its own
 * and beep at nothing. Match a whole word instead.
 */

/** Lowercase, strip punctuation, collapse whitespace. */
export function cleanTranscript(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Index where the wake word starts in a cleaned transcript, or -1.
 * `"hey honey, what's the time"` → index of "honey"; `"money"` → -1.
 */
export function wakeIndex(text: string, keyword: string): number {
  const word = cleanTranscript(keyword);
  const haystack = cleanTranscript(text);
  if (!word || !haystack) return -1;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\s)(${escaped})(?=\\s|$|[,.!?;:])`, 'i').exec(haystack);
  return match ? match.index + match[0].length - match[1].length : -1;
}

/** The utterance with the wake word and everything before it removed. */
export function stripWakeWord(text: string, keyword: string): string {
  const index = wakeIndex(text, keyword);
  const haystack = cleanTranscript(text);
  const word = cleanTranscript(keyword);
  if (index < 0) return haystack;
  return haystack.slice(index + word.length).trim();
}
