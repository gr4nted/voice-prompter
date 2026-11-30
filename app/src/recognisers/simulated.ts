import { noisySpeech, type RecognitionResult, type Recognizer } from '@voice-prompter/engine';

/**
 * Demo and test recogniser: "reads" the script aloud at a fixed pace with realistic
 * mistakes (wrong words, dropped words, ad-libs). Needs no microphone.
 */
export class SimulatedRecogniser implements Recognizer {
  readonly name = 'Simulated reader';
  private listeners = new Set<(r: RecognitionResult) => void>();
  private timer: number | undefined;

  constructor(
    private readonly spoken: () => string[],
    private readonly startAt: () => number,
    private readonly wpm: () => number,
  ) {}

  async start(): Promise<void> {
    await this.stop();
    const stream = noisySpeech(this.spoken().slice(this.startAt()), { seed: Date.now() % 100000 });
    let i = 0;
    this.timer = window.setInterval(() => {
      const word = stream[i++];
      if (word === undefined) {
        void this.stop();
        return;
      }
      for (const listener of this.listeners) listener({ words: [word], final: true });
    }, 60000 / this.wpm());
  }

  async stop(): Promise<void> {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
  }

  onResult(listener: (r: RecognitionResult) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onError(): () => void {
    return () => {};
  }
}
