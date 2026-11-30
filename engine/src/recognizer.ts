import type { RecognitionResult } from './transcript';

/**
 * Contract every speech source implements: an on-device model, a platform API,
 * or a simulator for tests and demos. The aligner never knows which one it is talking to.
 */
export interface Recognizer {
  readonly name: string;
  /** Begin listening. Rejects if the microphone or model is unavailable. */
  start(): Promise<void>;
  stop(): Promise<void>;
  onResult(listener: (result: RecognitionResult) => void): () => void;
  onError(listener: (error: Error) => void): () => void;
  /** Optional status updates while starting or running (e.g. one-time model download progress). */
  onStatus?(listener: (message: string) => void): () => void;
  /** Optional hook to flush any in-progress utterance buffer after a manual jump/resync. */
  reset?(): void;
}
