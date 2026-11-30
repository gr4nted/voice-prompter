import { getCurrentWindow } from '@tauri-apps/api/window';

/** True when running inside the Tauri shell rather than a plain browser (e.g. `npm run dev:ui`). */
export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Window controls. Each is a no-op in a plain browser so the UI can still be developed there. */
export const win = {
  async startResize(): Promise<void> {
    if (isTauri()) await getCurrentWindow().startResizeDragging('SouthEast');
  },
  async setClickThrough(on: boolean): Promise<void> {
    if (isTauri()) await getCurrentWindow().setIgnoreCursorEvents(on);
  },
  async setContentProtected(on: boolean): Promise<void> {
    if (isTauri()) await getCurrentWindow().setContentProtected(on);
  },
  async setAlwaysOnTop(on: boolean): Promise<void> {
    if (isTauri()) await getCurrentWindow().setAlwaysOnTop(on);
  },
  async hide(): Promise<void> {
    if (isTauri()) await getCurrentWindow().hide();
  },
  async show(): Promise<void> {
    if (isTauri()) await getCurrentWindow().show();
  },
  async isVisible(): Promise<boolean> {
    return isTauri() ? getCurrentWindow().isVisible() : true;
  },
};
