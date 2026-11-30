/**
 * Converts numeric tokens (years, cardinals, decimals, ordinals, percentages,
 * currencies, decades, shorthand magnitudes, and mixed alphanumerics) into the
 * lowercase spoken words a speech recogniser emits.
 */

const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
] as const;

const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'] as const;

const SCALES: ReadonlyArray<readonly [number, string]> = [
  [1_000_000_000_000, 'trillion'],
  [1_000_000_000, 'billion'],
  [1_000_000, 'million'],
  [1_000, 'thousand'],
];

const CURRENCY_UNITS: Record<string, readonly [string, string, string]> = {
  $: ['dollar', 'dollars', 'cents'],
  '£': ['pound', 'pounds', 'pence'],
  '€': ['euro', 'euros', 'cents'],
  '¥': ['yen', 'yen', ''],
};

const ORDINAL_OVERRIDES: Record<string, string> = {
  one: 'first',
  two: 'second',
  three: 'third',
  five: 'fifth',
  eight: 'eighth',
  nine: 'ninth',
  twelve: 'twelfth',
};

const DECADE_PLURALS: Record<number, string> = {
  20: 'twenties',
  30: 'thirties',
  40: 'forties',
  50: 'fifties',
  60: 'sixties',
  70: 'seventies',
  80: 'eighties',
  90: 'nineties',
};

/** Spell a non-negative integer < 1,000. */
function belowThousand(n: number): string[] {
  const out: string[] = [];
  if (n >= 100) {
    out.push(ONES[Math.floor(n / 100)] ?? 'zero', 'hundred');
    n %= 100;
  }
  if (n >= 20) {
    out.push(TENS[Math.floor(n / 10)] ?? '');
    const rem = n % 10;
    if (rem > 0) out.push(ONES[rem] ?? '');
  } else if (n > 0) {
    out.push(ONES[n] ?? '');
  }
  return out;
}

/** Spell any non-negative integer up to 999 trillion; larger strings fall back to digit-by-digit. */
export function integerToWords(digits: string): string[] {
  if (!/^\d+$/.test(digits)) return [];
  if (digits.length > 1 && digits.startsWith('0')) {
    return digitsToWords(digits);
  }
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n >= 1_000_000_000_000_000) {
    return digitsToWords(digits);
  }
  if (n === 0) return ['zero'];

  const out: string[] = [];
  let rem = n;
  for (const [scale, label] of SCALES) {
    if (rem >= scale) {
      out.push(...belowThousand(Math.floor(rem / scale)), label);
      rem %= scale;
    }
  }
  if (rem > 0) out.push(...belowThousand(rem));
  return out;
}

function digitsToWords(digits: string): string[] {
  const out: string[] = [];
  for (const ch of digits) {
    const d = Number(ch);
    if (d >= 0 && d <= 9) out.push(ONES[d] ?? 'zero');
  }
  return out;
}

/** Spell a bare 4-digit year in 1900–2099 the way presenters naturally say it. */
function yearToWords(year: number): string[] {
  const hi = Math.floor(year / 100);
  const lo = year % 100;
  if (year === 2000) return ['two', 'thousand'];
  if (year > 2000 && year < 2010) return ['two', 'thousand', ONES[lo] ?? ''];
  if (lo === 0) return [...belowThousand(hi), 'hundred'];
  if (lo < 10) return [...belowThousand(hi), 'oh', ONES[lo] ?? ''];
  return [...belowThousand(hi), ...belowThousand(lo)];
}

function toOrdinal(words: string[]): string[] {
  const last = words[words.length - 1];
  if (!last) return words;
  let ord: string;
  if (ORDINAL_OVERRIDES[last]) {
    ord = ORDINAL_OVERRIDES[last];
  } else if (last.endsWith('y')) {
    ord = `${last.slice(0, -1)}ieth`;
  } else {
    ord = `${last}th`;
  }
  return [...words.slice(0, -1), ord];
}

function numberPartToWords(intStr: string, fracStr: string | undefined, allowYear: boolean): string[] {
  const cleanInt = intStr.replace(/,/g, '');
  if (fracStr !== undefined) {
    return [...integerToWords(cleanInt), 'point', ...digitsToWords(fracStr)];
  }
  if (allowYear && !intStr.includes(',') && /^\d{4}$/.test(cleanInt)) {
    const y = Number(cleanInt);
    if (y >= 1900 && y <= 2099) return yearToWords(y);
  }
  return integerToWords(cleanInt);
}

function magnitudeWord(suffix: string, hasCurrency: boolean): string | null {
  switch (suffix) {
    case 'k':
    case 'K':
      return 'thousand';
    case 'M':
      return 'million';
    case 'm':
      return hasCurrency ? 'million' : null;
    case 'B':
      return 'billion';
    case 'b':
      return hasCurrency ? 'billion' : null;
    case 'T':
      return 'trillion';
    case 't':
      return hasCurrency ? 'trillion' : null;
    default:
      return null;
  }
}

/** Strip surrounding punctuation (brackets, quotes, sentence punctuation) while keeping currency/sign/percent. */
function trimOuterPunctuation(raw: string): string {
  return raw.replace(/^[^\p{L}\p{N}$£€¥−-]+|[^\p{L}\p{N}%]+$/gu, '');
}

/**
 * If `raw` contains digits, expand it into spoken words. Returns `null` if `raw`
 * has no digits so the caller can use normal word normalisation.
 */
export function expandNumericToken(raw: string): string[] | null {
  if (!/\d/.test(raw)) return null;

  const trimmed = trimOuterPunctuation(raw);
  if (!trimmed || !/\d/.test(trimmed)) return null;

  // 1. Decades: 1990s, 1990's, 2020s, 80s
  const decade = /^((?:19|20)?(?:[2-9]0|00))['’]?s$/i.exec(trimmed);
  if (decade) {
    const digits = decade[1] ?? '';
    const num = Number(digits);
    if (num === 2000) return ['two', 'thousands'];
    if (num === 1900) return ['nineteen', 'hundreds'];
    if (num >= 1920 && num <= 2090) {
      const hi = Math.floor(num / 100);
      const lo = num % 100;
      const plural = DECADE_PLURALS[lo];
      if (plural) return [...belowThousand(hi), plural];
    }
    const plural = DECADE_PLURALS[num];
    if (plural) return [plural];
  }

  // 2. Ordinals: 1st, 2nd, 3rd, 21st, 100th
  const ordinal = /^(\d{1,3}(?:,\d{3})*|\d+)(st|nd|rd|th)$/i.exec(trimmed);
  if (ordinal) {
    const base = integerToWords((ordinal[1] ?? '').replace(/,/g, ''));
    return base.length > 0 ? toOrdinal(base) : null;
  }

  // 3. Currency, signed numbers, decimals, shorthand magnitudes (10k, $1.5M), and percentages
  const numeric =
    /^([−-])?([$£€¥])?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?([kKmMbBtT])?(%)?$/.exec(trimmed);
  if (numeric) {
    const [, sign, currency, intPart = '', fracPart, magSuffix, percent] = numeric;
    const mag = magSuffix ? magnitudeWord(magSuffix, Boolean(currency)) : null;
    // Reject unknown/ambiguous lowercase suffixes like "5m" (five meters) -> fall through to alphanumeric split.
    if (!magSuffix || mag !== null) {
      const out: string[] = [];
      if (sign) out.push('minus');

      const unit = currency ? CURRENCY_UNITS[currency] : undefined;
      if (unit && !mag && fracPart && fracPart.length === 2 && unit[2]) {
        const whole = Number(intPart.replace(/,/g, ''));
        const cents = Number(fracPart);
        out.push(...integerToWords(intPart.replace(/,/g, '')));
        out.push(whole === 1 ? unit[0] : unit[1]);
        if (cents > 0) {
          out.push(...integerToWords(String(cents)), unit[2]);
        }
      } else {
        const allowYear = !sign && !currency && !mag && !percent;
        out.push(...numberPartToWords(intPart, fracPart, allowYear));
        if (mag) out.push(mag);
        if (unit) {
          const isOne = !fracPart && !mag && intPart.replace(/,/g, '') === '1';
          out.push(isOne ? unit[0] : unit[1]);
        }
      }

      if (percent) out.push('percent');
      return out;
    }
  }

  // 4. Mixed alphanumeric tokens like Q3, CO2, 3D, 5G, v2 -> split on letter/digit boundaries.
  const runs = trimmed.match(/\p{L}+|\d+/gu);
  if (runs && runs.length > 0) {
    const out: string[] = [];
    for (const run of runs) {
      if (/^\d+$/.test(run)) {
        out.push(...numberPartToWords(run, undefined, true));
      } else {
        const clean = run
          .normalize('NFKD')
          .replace(/\p{M}+/gu, '')
          .toLowerCase();
        if (clean) out.push(clean);
      }
    }
    return out.length > 0 ? out : null;
  }

  return null;
}
