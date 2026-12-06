/* ============================================================================
   End of speech.

   Chrome's recogniser finalises when it feels like it: a sentence like "who are
   you" can arrive as a final "wh" followed by an interim "o are you". Sending on
   the first final cut people off mid-sentence, and sending on a blind timer cut
   them off mid-breath. So the sentence is assembled, and submission waits until
   the microphone has actually gone quiet.
   ========================================================================== */

export interface EndpointSample {
  /** ms since the transcript last changed */
  stable: number;
  /** ms since the mic last rose above the room's noise floor */
  quiet: number;
  /** true when a microphone energy gate is measuring the room */
  gated: boolean;
  /** ms since this sentence started */
  waited: number;
}

export const ENDPOINT = {
  /** the words must have stopped changing for this long… */
  stableMin: 500,
  /** …and the room must have been silent for this long. People pause to think
      mid-sentence; a beat under a second must not end the sentence. */
  quietMin: 850,
  /** without an energy gate, fall back to a longer pure-silence wait */
  ungatedStable: 1500,
  /** never hold a sentence hostage, even in a noisy room */
  cap: 9000,
} as const;

export function shouldCommit({ stable, quiet, gated, waited }: EndpointSample): boolean {
  if (waited > ENDPOINT.cap) return true;
  if (!gated) return stable > ENDPOINT.ungatedStable;
  return stable > ENDPOINT.stableMin && quiet > ENDPOINT.quietMin;
}

/**
 * Fold a newly finalised fragment into the sentence being built. Chrome can
 * re-deliver the tail of a final, so a fragment already at the end is ignored
 * rather than doubled.
 */
export function mergeTranscript(
  finals: string,
  finalSegment: string,
  interim: string,
): { finals: string; text: string } {
  const piece = finalSegment.trim();
  let next = finals.trim();
  if (piece && !next.endsWith(piece)) next = next ? `${next} ${piece}` : piece;
  const tail = interim.trim();
  const text = (next + (tail ? ` ${tail}` : '')).trim();
  return { finals: next, text };
}
