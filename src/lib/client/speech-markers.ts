/**
 * Fish Audio expressive marker handling, shared by the speech pipeline and
 * the conversation UI.
 *
 * Markers the LLM emits (per the Fish Audio S2.1 format):
 *   - Stage directions:      [calm, measured]
 *   - Whisper tags:          <whisper>Excellent.</whisper>
 *   - Phoneme tags:          <|phoneme_start|>EH1 N JH AH0 N IH1 R<|phoneme_end|>
 *
 * They must reach Fish Audio verbatim (it performs them), but must be
 * hidden/cleaned for display and for the browser speech fallback.
 */

export interface SpeechSegment {
  /** "text" = plain prose, "direction" = bracketed stage direction,
   *  "whisper" = whispered word(s), "phoneme" = pronunciation hint. */
  type: "text" | "direction" | "whisper" | "phoneme";
  text: string;
}

const PHONEME_TAG_RE = /<\|phoneme_start\|>[\s\S]*?<\|phoneme_end\|>/g;
const WHISPER_TAG_RE = /<whisper>([\s\S]*?)<\/whisper>/g;
const STAGE_DIRECTION_RE = /\[([^\][\n]{1,60})\]/g;

/** Tokenize marked-up text into renderable segments. */
export function tokenizeSpeechMarkers(text: string): SpeechSegment[] {
  const segments: SpeechSegment[] = [];
  // Walk the string with a combined matcher, longest-match first.
  const tokenRe =
    /(<\|phoneme_start\|>[\s\S]*?<\|phoneme_end\|>)|(<whisper>[\s\S]*?<\/whisper>)|(\[[^\][\n]{1,60}\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) segments.push({ type: "text", text: text.slice(last, m.index) });
    const token = m[0];
    if (token.startsWith("<|phoneme_start|>")) {
      const phonemes = token
        .replace(/<\|phoneme_start\|>/, "")
        .replace(/<\|phoneme_end\|>/, "")
        .trim();
      segments.push({ type: "phoneme", text: phonemes });
    } else if (token.startsWith("<whisper>")) {
      segments.push({ type: "whisper", text: token.replace(/<\/?whisper>/g, "").trim() });
    } else {
      segments.push({ type: "direction", text: token.slice(1, -1).trim() });
    }
    last = m.index + token.length;
  }
  if (last < text.length) segments.push({ type: "text", text: text.slice(last) });
  return segments.filter((s) => s.text.length > 0);
}

/** Remove all markers, returning clean plain prose (for browser TTS etc.). */
export function stripSpeechMarkers(text: string): string {
  return text
    .replace(PHONEME_TAG_RE, "")
    .replace(WHISPER_TAG_RE, "$1")
    .replace(STAGE_DIRECTION_RE, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
