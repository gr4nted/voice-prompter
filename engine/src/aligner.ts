import { editDistance, normalizeHeard } from './normalize';
import { parseScript, type ParsedScript } from './script';

export interface AlignerOptions {
  /** How many of the most recently heard words to match. */
  windowSize: number;
  /** Spoken words ahead of the current position that are searched normally. */
  lookahead: number;
  /** Spoken words behind the current position that are searched normally. */
  lookback: number;
  /** Minimum alignment score for a far-away or backward match. */
  minScore: number;
  /** Lower bar for a match close ahead of the reader, so the first words of a script register. */
  nearScore: number;
  /** "Close ahead" means within this many spoken words. */
  nearRange: number;
  /** Score needed for a forward jump beyond `lookahead / 2`, e.g. skipping a paragraph. */
  jumpScore: number;
  /** Score needed to jump backward (reader restarts a sentence) or across the whole script. */
  restartScore: number;
  /** Score lost per word of forward distance, to prefer the nearest of two similar matches. */
  forwardPenalty: number;
  /** Score lost per word of backward distance. Larger than forward, since readers rarely go back. */
  backwardPenalty: number;
}

export const DEFAULT_OPTIONS: AlignerOptions = {
  windowSize: 8,
  lookahead: 60,
  lookback: 12,
  minScore: 4,
  nearScore: 2,
  nearRange: 8,
  jumpScore: 6,
  restartScore: 8,
  forwardPenalty: 0.04,
  backwardPenalty: 0.25,
};

export interface AlignResult {
  /** Index of the next spoken word to be read. */
  position: number;
  /** True if the position changed. */
  moved: boolean;
  /** True if the heard words matched the script somewhere acceptable. */
  matched: boolean;
  /** Raw alignment score of the chosen match (0 when nothing matched). */
  score: number;
}

/** Pair score: exact long words are worth most, short common words little, near-misses something. */
function pairScore(heard: string, script: string): number {
  if (heard === script) return heard.length <= 3 ? 1 : 2;
  if (heard.length >= 5 && script.length >= 5) {
    const longest = Math.max(heard.length, script.length);
    if (Math.abs(heard.length - script.length) <= 0.28 * longest) {
      if (1 - editDistance(heard, script) / longest >= 0.72) return 1.2;
    }
  }
  return -1;
}

const GAP = -1;

interface Candidate {
  /** Index of the last matched spoken word. */
  end: number;
  score: number;
  effective: number;
  dist: number;
}

export class ScriptAligner {
  readonly script: ParsedScript;
  readonly options: AlignerOptions;
  private pos = 0;

  constructor(script: string | ParsedScript, options: Partial<AlignerOptions> = {}) {
    this.script = typeof script === 'string' ? parseScript(script) : script;
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  /** Index of the next spoken word to be read. */
  get position(): number {
    return this.pos;
  }

  get spokenCount(): number {
    return this.script.spoken.length;
  }

  get finished(): boolean {
    return this.pos >= this.spokenCount;
  }

  /** Move the reading position, e.g. when the presenter clicks a word or uses a hotkey. */
  seek(spokenIndex: number): void {
    this.pos = Math.max(0, Math.min(this.spokenCount, Math.floor(spokenIndex)));
  }

  /** Start of the sentence before the current one (or the start of the current one if mid-sentence). */
  prevSentenceStart(from = this.pos): number {
    let found = 0;
    for (const start of this.script.sentenceStarts) {
      if (start >= from) break;
      found = start;
    }
    return found;
  }

  nextSentenceStart(from = this.pos): number {
    for (const start of this.script.sentenceStarts) if (start > from) return start;
    return this.spokenCount;
  }

  /**
   * Match the latest heard words against the script and update the position.
   * `heard` is the recent tail of the transcript (see TranscriptBuffer). The call is
   * idempotent: feeding the same tail twice leaves the position unchanged.
   */
  update(heard: readonly string[]): AlignResult {
    const o = this.options;
    const words = normalizeHeard(heard).slice(-o.windowSize);
    const none: AlignResult = { position: this.pos, moved: false, matched: false, score: 0 };
    if (words.length === 0 || this.spokenCount === 0) return none;

    const lo = Math.max(0, this.pos - o.lookback);
    const hi = Math.min(this.spokenCount, this.pos + o.lookahead);
    let best = this.search(words, lo, hi);

    // Nothing acceptable nearby: look across the whole script for a confident restart or skip.
    if (!best && (lo > 0 || hi < this.spokenCount) && words.length >= 4) {
      best = this.search(words, 0, this.spokenCount);
    }
    if (!best) return none;

    const next = best.end + 1;
    // A small backward result is a recogniser revising its own words, not the reader going back.
    const settled = best.dist < 0 && best.dist >= -3;
    const newPos = settled ? this.pos : next;
    const moved = newPos !== this.pos;
    this.pos = newPos;
    return { position: this.pos, moved, matched: true, score: best.score };
  }

  /** Local alignment of `words` against spoken[lo, hi). Returns the best acceptable match or null. */
  private search(words: string[], lo: number, hi: number): Candidate | null {
    const spoken = this.script.spoken;
    const m = words.length;
    const n = hi - lo;
    if (n <= 0) return null;

    // The last (or nearly last) heard word must take part, so stale earlier words
    // cannot drag the position back to where the reader was a few seconds ago.
    const minI = m >= 4 ? m - 2 : m - 1;

    let prev = new Array<number>(n + 1).fill(0);
    let best: Candidate | null = null;

    for (let i = 1; i <= m; i++) {
      const cur = new Array<number>(n + 1).fill(0);
      const heardWord = words[i - 1] ?? '';
      for (let j = 1; j <= n; j++) {
        const scriptWord = spoken[lo + j - 1]?.norm ?? '';
        const diag = (prev[j - 1] ?? 0) + pairScore(heardWord, scriptWord);
        const up = (prev[j] ?? 0) + GAP;
        const left = (cur[j - 1] ?? 0) + GAP;
        const h = Math.max(0, diag, up, left);
        cur[j] = h;

        if (i >= minI && h > 0) {
          const end = lo + j - 1;
          const cand = this.judge(end, h);
          if (cand && (!best || cand.effective > best.effective || (cand.effective === best.effective && end > best.end))) {
            best = cand;
          }
        }
      }
      prev = cur;
    }
    return best;
  }

  /** Apply distance-dependent thresholds and penalties to a raw alignment score. */
  private judge(end: number, score: number): Candidate | null {
    const o = this.options;
    const dist = end + 1 - this.pos; // how far the reader would move
    let needed: number;
    let penalty: number;
    if (dist >= 0) {
      penalty = o.forwardPenalty * dist;
      if (dist <= o.nearRange) needed = o.nearScore;
      else if (dist <= o.lookahead / 2) needed = o.minScore;
      else needed = o.jumpScore;
    } else {
      penalty = o.backwardPenalty * -dist;
      needed = dist >= -3 ? o.nearScore : o.restartScore;
    }
    if (score < needed) return null;
    return { end, score, effective: score - penalty, dist };
  }
}
