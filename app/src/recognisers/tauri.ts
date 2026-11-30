import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { RecognitionResult, Recognizer } from '@voice-prompter/engine';

/**
 * Bridge to the on-device recogniser that lives in the Rust side of the app.
 *
 * Contract: the `start_listening` command starts the microphone and model, and the Rust side
 * emits `transcript` events shaped as `{ words: string[], final: boolean }`, plus optional
 * `speech-status` and `speech-error` string events. The `stop_listening` command stops them.
 * Any model (sherpa-onnx, whisper.cpp, Vosk) can sit behind this contract without UI changes.
 */
export class TauriRecogniser implements Recognizer {
  readonly name = 'On-device recogniser';
  private listeners = new Set<(r: RecognitionResult) => void>();
  private errors = new Set<(e: Error) => void>();
  private statuses = new Set<(message: string) => void>();
  private unlisteners: UnlistenFn[] = [];

  constructor(private readonly deviceName: () => string | null = () => null) {}

  async start(): Promise<void> {
    this.clearListeners();
    this.unlisteners = await Promise.all([
      listen<RecognitionResult>('transcript', (event) => {
        for (const listener of this.listeners) listener(event.payload);
      }),
      listen<string>('speech-status', (event) => {
        for (const listener of this.statuses) listener(event.payload);
      }),
      listen<string>('speech-error', (event) => {
        const error = new Error(event.payload);
        for (const listener of this.errors) listener(error);
      }),
    ]);

    try {
      await invoke('start_listening', { deviceName: this.deviceName() });
    } catch (error) {
      this.clearListeners();
      throw new Error(typeof error === 'string' ? error : String(error));
    }
  }

  async stop(): Promise<void> {
    this.clearListeners();
    await invoke('stop_listening').catch(() => undefined);
  }

  onResult(listener: (r: RecognitionResult) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onError(listener: (e: Error) => void): () => void {
    this.errors.add(listener);
    return () => this.errors.delete(listener);
  }

  onStatus(listener: (message: string) => void): () => void {
    this.statuses.add(listener);
    return () => this.statuses.delete(listener);
  }

  reset(): void {
    void invoke('reset_listening').catch(() => undefined);
  }

  private clearListeners(): void {
    for (const unlisten of this.unlisteners) unlisten();
    this.unlisteners = [];
  }
}
