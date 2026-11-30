import { normalizeHeard } from './normalize';
import { ScriptAligner, type AlignResult } from './aligner';

/** One message from a speech recogniser. Interim results replace each other until a final arrives. */
export interface RecognitionResult {
  /** Words or phrases, in spoken order. */
  words: string[];
  /** False for a hypothesis that may still change, true once the recogniser commits to it. */
  final: boolean;
}

/** Rolling record of what was heard: committed words plus the current unstable hypothesis. */
export class TranscriptBuffer {
  private finals: string[] = [];
  private interim: string[] = [];

  constructor(private readonly keep = 16) {}

  push(result: RecognitionResult): void {
    const words = normalizeHeard(result.words);
    if (result.final) {
      this.finals.push(...words);
      if (this.finals.length > this.keep) this.finals.splice(0, this.finals.length - this.keep);
      this.interim = [];
    } else {
      this.interim = words;
    }
  }

  /** The most recent words, committed then interim. */
  tail(count = this.keep): string[] {
    return [...this.finals, ...this.interim].slice(-count);
  }

  clear(): void {
    this.finals = [];
    this.interim = [];
  }
}

/** Glue: recogniser results in, script position out. */
export class VoiceFollower {
  private readonly buffer = new TranscriptBuffer();

  constructor(readonly aligner: ScriptAligner) {}

  handle(result: RecognitionResult): AlignResult {
    this.buffer.push(result);
    return this.aligner.update(this.buffer.tail(this.aligner.options.windowSize));
  }

  /** Forget the heard words, e.g. after the presenter jumps with a hotkey. */
  resync(spokenIndex: number): void {
    this.buffer.clear();
    this.aligner.seek(spokenIndex);
  }
}
