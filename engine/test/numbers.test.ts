import { describe, expect, it } from 'vitest';
import {
  expandNumericToken,
  normalizeHeard,
  normalizeToWords,
  parseScript,
  ScriptAligner,
  VoiceFollower,
} from '../src';

describe('expandNumericToken', () => {
  it('spells cardinals, commas, leading zeros, and negatives', () => {
    expect(expandNumericToken('0')).toEqual(['zero']);
    expect(expandNumericToken('42')).toEqual(['forty', 'two']);
    expect(expandNumericToken('305')).toEqual(['three', 'hundred', 'five']);
    expect(expandNumericToken('1,000')).toEqual(['one', 'thousand']);
    expect(expandNumericToken('2,500')).toEqual(['two', 'thousand', 'five', 'hundred']);
    expect(expandNumericToken('1,250,000')).toEqual(['one', 'million', 'two', 'hundred', 'fifty', 'thousand']);
    expect(expandNumericToken('007')).toEqual(['zero', 'zero', 'seven']);
    expect(expandNumericToken('-5')).toEqual(['minus', 'five']);
    expect(expandNumericToken('-12.5')).toEqual(['minus', 'twelve', 'point', 'five']);
  });

  it('spells bare 4-digit years naturally while keeping comma-formatted numbers cardinal', () => {
    expect(expandNumericToken('1900')).toEqual(['nineteen', 'hundred']);
    expect(expandNumericToken('1905')).toEqual(['nineteen', 'oh', 'five']);
    expect(expandNumericToken('1995')).toEqual(['nineteen', 'ninety', 'five']);
    expect(expandNumericToken('2000')).toEqual(['two', 'thousand']);
    expect(expandNumericToken('2008')).toEqual(['two', 'thousand', 'eight']);
    expect(expandNumericToken('2026')).toEqual(['twenty', 'twenty', 'six']);
    expect(expandNumericToken('1,999')).toEqual(['one', 'thousand', 'nine', 'hundred', 'ninety', 'nine']);
  });

  it('spells decimals, percentages, ordinals, and decades', () => {
    expect(expandNumericToken('3.14')).toEqual(['three', 'point', 'one', 'four']);
    expect(expandNumericToken('0.05')).toEqual(['zero', 'point', 'zero', 'five']);
    expect(expandNumericToken('45%')).toEqual(['forty', 'five', 'percent']);
    expect(expandNumericToken('(99.5%)')).toEqual(['ninety', 'nine', 'point', 'five', 'percent']);
    expect(expandNumericToken('1st')).toEqual(['first']);
    expect(expandNumericToken('2nd')).toEqual(['second']);
    expect(expandNumericToken('3rd')).toEqual(['third']);
    expect(expandNumericToken('4th')).toEqual(['fourth']);
    expect(expandNumericToken('12th')).toEqual(['twelfth']);
    expect(expandNumericToken('20th')).toEqual(['twentieth']);
    expect(expandNumericToken('21st')).toEqual(['twenty', 'first']);
    expect(expandNumericToken('80s')).toEqual(['eighties']);
    expect(expandNumericToken("'90s")).toEqual(['nineties']);
    expect(expandNumericToken('1990s')).toEqual(['nineteen', 'nineties']);
    expect(expandNumericToken("1990's")).toEqual(['nineteen', 'nineties']);
    expect(expandNumericToken('2020s')).toEqual(['twenty', 'twenties']);
  });

  it('spells currencies and magnitude suffixes without misreading units like 5m', () => {
    expect(expandNumericToken('$1')).toEqual(['one', 'dollar']);
    expect(expandNumericToken('$50')).toEqual(['fifty', 'dollars']);
    expect(expandNumericToken('$2,500')).toEqual(['two', 'thousand', 'five', 'hundred', 'dollars']);
    expect(expandNumericToken('$19.99,')).toEqual(['nineteen', 'dollars', 'ninety', 'nine', 'cents']);
    expect(expandNumericToken('$15.00')).toEqual(['fifteen', 'dollars']);
    expect(expandNumericToken('$1.5M')).toEqual(['one', 'point', 'five', 'million', 'dollars']);
    expect(expandNumericToken('$3.2b')).toEqual(['three', 'point', 'two', 'billion', 'dollars']);
    expect(expandNumericToken('£100')).toEqual(['one', 'hundred', 'pounds']);
    expect(expandNumericToken('€20')).toEqual(['twenty', 'euros']);
    expect(expandNumericToken('10k')).toEqual(['ten', 'thousand']);
    expect(expandNumericToken('5M')).toEqual(['five', 'million']);
    expect(expandNumericToken('5m')).toEqual(['five', 'm']);
  });

  it('splits mixed alphanumeric codes and ignores non-numeric words', () => {
    expect(expandNumericToken('Q3')).toEqual(['q', 'three']);
    expect(expandNumericToken('CO2')).toEqual(['co', 'two']);
    expect(expandNumericToken('3D')).toEqual(['three', 'd']);
    expect(expandNumericToken('5G.')).toEqual(['five', 'g']);
    expect(expandNumericToken('hello')).toBeNull();
    expect(normalizeToWords('2026.')).toEqual(['twenty', 'twenty', 'six']);
    expect(normalizeHeard(['in', '2026', 'um', '45%'])).toEqual([
      'in',
      'twenty',
      'twenty',
      'six',
      'forty',
      'five',
      'percent',
    ]);
  });
});

describe('number alignment in presentations', () => {
  it('tracks multi-word spoken ranges per display token', () => {
    const parsed = parseScript('In 2026 we grew 45%.');
    const yearToken = parsed.tokens.find((t) => t.text === '2026');
    const pctToken = parsed.tokens.find((t) => t.text === '45%.');
    expect(yearToken).toMatchObject({ kind: 'word', spokenIndex: 1, spokenLength: 3 });
    expect(pctToken).toMatchObject({ kind: 'word', spokenIndex: 6, spokenLength: 3 });
    expect(parsed.spoken.map((s) => s.norm)).toEqual([
      'in',
      'twenty',
      'twenty',
      'six',
      'we',
      'grew',
      'forty',
      'five',
      'percent',
    ]);
  });

  it('follows a script with years, currency, decimals, ordinals, and alphanumerics', () => {
    const script =
      'In 2026 our Q3 revenue grew by 45.5% to $2.5M, ranking 1st in the region since the 1990s.';
    const aligner = new ScriptAligner(script);
    const follower = new VoiceFollower(aligner);

    const heard =
      'in twenty twenty six our q three revenue grew by forty five point five percent to two point five million dollars ranking first in the region since the nineteen nineties';
    for (const word of heard.split(' ')) {
      follower.handle({ words: [word], final: true });
    }
    expect(aligner.finished).toBe(true);
  });

  it('stays locked on alternate spoken forms like "two thousand twenty six" and "one hundred and fifty"', () => {
    const script = 'In 2026 we served 150 schools and saved $2,500 per semester for each campus.';
    const aligner = new ScriptAligner(script);
    const follower = new VoiceFollower(aligner);

    const heard =
      'in two thousand and twenty six we served one hundred and fifty schools and saved twenty five hundred dollars per semester for each campus';
    for (const word of heard.split(' ')) {
      follower.handle({ words: [word], final: true });
    }
    expect(aligner.finished).toBe(true);
  });

  it('matches when the recogniser itself emits digits and streaming interim partials', () => {
    const script = 'By 2026 solar costs fell 45% across the region.';
    const aligner = new ScriptAligner(script);
    const follower = new VoiceFollower(aligner);

    // Simulate streaming sherpa-onnx partial hypotheses followed by committed finals.
    follower.handle({ words: ['by', 'twen'], final: false });
    follower.handle({ words: ['by', 'twenty', 'twenty', 'six'], final: false });
    follower.handle({ words: ['by', '2026', 'solar', 'costs'], final: true });
    expect(aligner.position).toBe(6);

    follower.handle({ words: ['fell', '45%', 'across', 'the', 'region'], final: true });
    expect(aligner.finished).toBe(true);
  });
});
