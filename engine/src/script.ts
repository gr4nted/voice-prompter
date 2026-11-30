import { normalizeToWords } from './normalize';

/**
 * A script is split into display tokens. Only `word` tokens are spoken and take
 * part in alignment; `symbol`, `cue` and `break` tokens are for display only.
 */
export type TokenKind = 'word' | 'symbol' | 'cue' | 'break';

export interface ScriptToken {
  /** Text as written, used for display. */
  text: string;
  kind: TokenKind;
  /** Normalised form for matching (space-joined when a token expands to multiple spoken words). Empty for non-word tokens. */
  norm: string;
  /** First spoken-word index for this token, or -1 for non-word tokens. */
  spokenIndex: number;
  /** Number of spoken words this token expands to (1 for ordinary words, >1 for numbers like "2026", 0 for non-words). */
  spokenLength: number;
}

export interface SpokenWord {
  norm: string;
  /** Index into `tokens`. */
  tokenIndex: number;
}

export interface ParsedScript {
  tokens: ScriptToken[];
  spoken: SpokenWord[];
  /** Spoken-word indices where a sentence starts. Always begins with 0 for a non-empty script. */
  sentenceStarts: number[];
}

/** `[PAUSE]`, `[SLIDE 3]` and similar markers: shown, never spoken. */
const CUE = /\[[^\]\n]*\]/g;
/** Split after an internal hyphen, dash or slash so "state-of-the-art" matches "state of the art", while keeping leading negative signs like "-5" intact. */
const SOFT_SPLIT = /(?<=[^\s–—/-][-–—/])(?=[^-–—/])/u;
const SENTENCE_END = /[.!?…]["'”’)\]]*$/u;

export function parseScript(text: string): ParsedScript {
  const tokens: ScriptToken[] = [];
  const spoken: SpokenWord[] = [];
  const sentenceStarts: number[] = [];
  let startNext = true;

  const addPiece = (piece: string): void => {
    const norms = normalizeToWords(piece);
    if (norms.length === 0) {
      tokens.push({ text: piece, kind: 'symbol', norm: '', spokenIndex: -1, spokenLength: 0 });
      return;
    }
    const spokenIndex = spoken.length;
    const tokenIndex = tokens.length;
    if (startNext) {
      sentenceStarts.push(spokenIndex);
      startNext = false;
    }
    for (const norm of norms) {
      spoken.push({ norm, tokenIndex });
    }
    tokens.push({
      text: piece,
      kind: 'word',
      norm: norms.join(' '),
      spokenIndex,
      spokenLength: norms.length,
    });
    if (SENTENCE_END.test(piece)) startNext = true;
  };

  const addChunk = (chunk: string): void => {
    for (const whole of chunk.split(/\s+/)) {
      if (!whole) continue;
      for (const piece of whole.split(SOFT_SPLIT)) if (piece) addPiece(piece);
    }
  };

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((line, lineIndex) => {
    let last = 0;
    for (const match of line.matchAll(CUE)) {
      const at = match.index ?? 0;
      addChunk(line.slice(last, at));
      tokens.push({ text: match[0], kind: 'cue', norm: '', spokenIndex: -1, spokenLength: 0 });
      last = at + match[0].length;
    }
    addChunk(line.slice(last));
    if (lineIndex < lines.length - 1) {
      tokens.push({ text: '\n', kind: 'break', norm: '', spokenIndex: -1, spokenLength: 0 });
      // A blank line also ends a sentence, so headings and bullet lines get their own start.
      startNext = true;
    }
  });

  return { tokens, spoken, sentenceStarts };
}
