/** Small deterministic PRNG so noisy-speech tests and demos are repeatable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface NoiseOptions {
  seed?: number;
  /** Chance a word is replaced by a similar-sounding wrong word. */
  substitution?: number;
  /** Chance a word is not heard at all. */
  drop?: number;
  /** Chance an extra ad-lib word is spoken after a word. */
  insert?: number;
}

const AD_LIBS = ['so', 'basically', 'right', 'you', 'know', 'actually', 'okay', 'well'];

/** Turn the words a presenter should say into the stream a flawed recogniser might report. */
export function noisySpeech(words: readonly string[], options: NoiseOptions = {}): string[] {
  const { seed = 1, substitution = 0.1, drop = 0.05, insert = 0.05 } = options;
  const rand = mulberry32(seed);
  const out: string[] = [];
  for (const word of words) {
    const roll = rand();
    if (roll < drop) {
      // not heard
    } else if (roll < drop + substitution) {
      out.push(word.length > 3 ? word.slice(0, -1) + 'x' : 'zzz');
    } else {
      out.push(word);
    }
    if (rand() < insert) out.push(AD_LIBS[Math.floor(rand() * AD_LIBS.length)] ?? 'so');
  }
  return out;
}
