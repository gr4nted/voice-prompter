import type { Recognizer } from '@voice-prompter/engine';
import type { SpeechSource } from '../settings';
import { SimulatedRecogniser } from './simulated';
import { TauriRecogniser } from './tauri';
import { WebSpeechRecogniser } from './webspeech';

export interface RecogniserContext {
  spoken: () => string[];
  startAt: () => number;
  wpm: () => number;
  microphone: () => string | null;
}

export function createRecogniser(source: SpeechSource, context: RecogniserContext): Recognizer {
  switch (source) {
    case 'tauri':
      return new TauriRecogniser(context.microphone);
    case 'webspeech':
      return new WebSpeechRecogniser();
    case 'simulated':
      return new SimulatedRecogniser(context.spoken, context.startAt, context.wpm);
  }
}
