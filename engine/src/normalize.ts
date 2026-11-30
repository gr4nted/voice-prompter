import { expandNumericToken } from './numbers';

/**
 * Word normalisation shared by the script parser and the recogniser input,
 * so "Don't", "don’t" and "dont" all compare equal, and numbers like "2026"
 * or "45%" expand into their spoken words on both sides.
 */

/** Filler sounds recognisers often emit. Dropped from heard words only. */
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm', 'mhm']);

export function normalizeWord(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '') // strip diacritics
    .toLowerCase()
    .replace(/['’`]/g, '') // don't -> dont
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * Normalise a single display token into one or more spoken words.
 * Pure words return `[norm]`; numeric tokens like `2026` or `45%` expand into
 * spoken words (`['twenty', 'twenty', 'six']`, `['forty', 'five', 'percent']`).
 */
export function normalizeToWords(raw: string): string[] {
  const expanded = expandNumericToken(raw);
  if (expanded) return expanded;
  const norm = normalizeWord(raw);
  return norm ? [norm] : [];
}

/** Turn recogniser output (words or whole phrases) into clean comparable words. */
export function normalizeHeard(words: readonly string[]): string[] {
  const out: string[] = [];
  for (const chunk of words) {
    for (const piece of chunk.split(/\s+/)) {
      if (!piece) continue;
      for (const norm of normalizeToWords(piece)) {
        if (norm && !FILLERS.has(norm)) out.push(norm);
      }
    }
  }
  return out;
}

/** Levenshtein edit distance. Inputs are short words, so the O(n*m) version is fine. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}
