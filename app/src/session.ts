import { ScriptAligner, VoiceFollower, parseScript, type RecognitionResult, type Recognizer } from '@voice-prompter/engine';
import type { PrompterView } from './prompter';
import { createRecogniser } from './recognisers';
import type { Settings } from './settings';

export interface SessionEvents {
  onRunning(running: boolean): void;
  onStatus(message: string): void;
}

/** Owns the script, the aligner and whichever speech source is active. */
export class Session {
  private aligner = new ScriptAligner('');
  private follower = new VoiceFollower(this.aligner);
  private recogniser: Recognizer | null = null;
  private unsubscribe: Array<() => void> = [];
  private timer: number | undefined;
  private running = false;

  constructor(
    private readonly view: PrompterView,
    private readonly events: SessionEvents,
    private readonly settings: () => Settings,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  async loadScript(text: string): Promise<void> {
    await this.pause();
    const parsed = parseScript(text);
    this.aligner = new ScriptAligner(parsed);
    this.follower = new VoiceFollower(this.aligner);
    this.view.render(parsed);
    this.events.onStatus(parsed.spoken.length === 0 ? 'The script is empty. Open Edit to add text.' : `${parsed.spoken.length} words ready`);
  }

  async toggle(): Promise<void> {
    if (this.running) await this.pause();
    else await this.start();
  }

  async start(): Promise<void> {
    if (this.running || this.aligner.spokenCount === 0) return;
    if (this.aligner.finished) this.seek(0);
    const s = this.settings();
    this.running = true;
    this.events.onRunning(true);

    if (s.mode === 'wpm') {
      this.startTimer(s.wpm);
      this.events.onStatus(`Fixed speed, ${s.wpm} words per minute`);
      return;
    }

    try {
      const recogniser = createRecogniser(s.source, {
        spoken: () => this.aligner.script.spoken.map((w) => w.norm),
        startAt: () => this.aligner.position,
        wpm: () => s.wpm,
        microphone: () => s.microphone,
      });
      this.unsubscribe.push(
        recogniser.onResult((result) => this.handleResult(result)),
        recogniser.onError((error) => this.events.onStatus(error.message)),
      );
      if (recogniser.onStatus) {
        this.unsubscribe.push(recogniser.onStatus((message) => this.events.onStatus(message)));
      }
      this.recogniser = recogniser;
      this.events.onStatus(`Starting ${recogniser.name}…`);
      await recogniser.start();
      if (!this.running || this.recogniser !== recogniser) {
        await recogniser.stop();
        return;
      }
      this.events.onStatus(`Listening (${recogniser.name})`);
    } catch (error) {
      await this.pause();
      this.events.onStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async pause(message?: string): Promise<void> {
    if (this.timer !== undefined) window.clearInterval(this.timer);
    this.timer = undefined;
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    const recogniser = this.recogniser;
    this.recogniser = null;
    await recogniser?.stop();
    if (this.running) {
      this.running = false;
      this.events.onRunning(false);
      this.events.onStatus(message ?? 'Paused');
    }
  }

  /** Jump to a spoken-word index, e.g. after a click or a hotkey. Also clears what was heard. */
  seek(spokenIndex: number): void {
    this.follower.resync(spokenIndex);
    this.recogniser?.reset?.();
    this.view.setPosition(this.aligner.position);
  }

  back(): void {
    this.seek(this.aligner.prevSentenceStart());
  }

  forward(): void {
    this.seek(this.aligner.nextSentenceStart());
  }

  private handleResult(result: RecognitionResult): void {
    const outcome = this.follower.handle(result);
    this.view.setPosition(this.aligner.position);
    const heard = result.words.join(' ');
    this.events.onStatus(`${outcome.matched ? 'Following' : 'Listening'} · heard: ${heard.slice(-70)}`);
    if (this.aligner.finished) void this.pause('End of script');
  }

  private startTimer(wpm: number): void {
    const tickMs = 50;
    let carry = 0;
    this.timer = window.setInterval(() => {
      carry += (wpm / 60) * (tickMs / 1000);
      if (carry < 1) return;
      const step = Math.floor(carry);
      carry -= step;
      this.aligner.seek(this.aligner.position + step);
      this.view.setPosition(this.aligner.position);
      if (this.aligner.finished) void this.pause('End of script');
    }, tickMs);
  }
}
