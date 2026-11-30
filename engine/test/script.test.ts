import { describe, expect, it } from 'vitest';
import { normalizeHeard, normalizeWord, parseScript } from '../src';

describe('normalizeWord', () => {
  it('ignores case, punctuation, apostrophes and diacritics', () => {
    expect(normalizeWord("Don't")).toBe('dont');
    expect(normalizeWord('don’t')).toBe('dont');
    expect(normalizeWord('Café,')).toBe('cafe');
    expect(normalizeWord('...')).toBe('');
  });

  it('drops filler sounds from heard speech only', () => {
    expect(normalizeHeard(['um', 'hello there', 'uh'])).toEqual(['hello', 'there']);
  });
});

describe('parseScript', () => {
  it('separates spoken words from cues, breaks and symbols', () => {
    const parsed = parseScript('Hello world.\n[PAUSE]\nNext — line');
    const kinds = parsed.tokens.map((t) => t.kind);
    expect(kinds).toEqual(['word', 'word', 'break', 'cue', 'break', 'word', 'symbol', 'word']);
    expect(parsed.spoken.map((s) => s.norm)).toEqual(['hello', 'world', 'next', 'line']);
  });

  it('maps spoken indices back to tokens', () => {
    const parsed = parseScript('[A] one two');
    expect(parsed.spoken.map((s) => parsed.tokens[s.tokenIndex]?.text)).toEqual(['one', 'two']);
  });

  it('splits hyphenated words so they match spoken words', () => {
    const parsed = parseScript('a state-of-the-art tool');
    expect(parsed.spoken.map((s) => s.norm)).toEqual(['a', 'state', 'of', 'the', 'art', 'tool']);
  });

  it('records sentence starts', () => {
    const parsed = parseScript('One two. Three four! Five\nSix seven');
    expect(parsed.sentenceStarts).toEqual([0, 2, 4, 5]);
  });

  it('handles an empty script', () => {
    const parsed = parseScript('');
    expect(parsed.spoken).toEqual([]);
    expect(parsed.sentenceStarts).toEqual([]);
  });
});
