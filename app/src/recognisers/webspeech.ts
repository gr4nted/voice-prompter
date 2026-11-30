import type { RecognitionResult, Recognizer } from '@voice-prompter/engine';

/** Minimal typings for the Web Speech API, which TypeScript's DOM lib does not include. */
interface SpeechAlternative {
  transcript: string;
}
interface SpeechResultItem {
  isFinal: boolean;
  0: SpeechAlternative;
}
interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<SpeechResultItem>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function findCtor(): SpeechRecognitionCtor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/**
 * Fallback for development. Many engines send audio to a cloud service, which breaks the
 * on-device promise, and availability inside desktop webviews varies. Not the shipping path.
 */
export class WebSpeechRecogniser implements Recognizer {
  readonly name = 'Browser speech API';
  private listeners = new Set<(r: RecognitionResult) => void>();
  private errors = new Set<(e: Error) => void>();
  private recognition: SpeechRecognitionLike | null = null;
  private wanted = false;

  async start(): Promise<void> {
    const Ctor = findCtor();
    if (!Ctor) throw new Error('The speech API is not available in this window.');
    this.wanted = true;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || 'en-US';
    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const item = event.results[i];
        if (!item) continue;
        const text = item[0].transcript;
        if (item.isFinal) this.emit({ words: text.split(/\s+/), final: true });
        else interim += ` ${text}`;
      }
      if (interim.trim()) this.emit({ words: interim.trim().split(/\s+/), final: false });
    };
    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      for (const listener of this.errors) listener(new Error(`Speech error: ${event.error}`));
    };
    // Engines stop after silence; keep listening until the presenter pauses.
    recognition.onend = () => {
      if (this.wanted) recognition.start();
    };
    this.recognition = recognition;
    recognition.start();
  }

  async stop(): Promise<void> {
    this.wanted = false;
    this.recognition?.stop();
    this.recognition = null;
  }

  onResult(listener: (r: RecognitionResult) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onError(listener: (e: Error) => void): () => void {
    this.errors.add(listener);
    return () => this.errors.delete(listener);
  }

  private emit(result: RecognitionResult): void {
    for (const listener of this.listeners) listener(result);
  }
}
