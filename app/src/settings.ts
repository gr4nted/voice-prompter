import { DEFAULT_HOTKEYS, HOTKEY_ACTIONS, type HotkeyMap } from './hotkeys';
import { isTauri } from './platform';

export type FollowMode = 'voice' | 'wpm';
export type SpeechSource = 'simulated' | 'webspeech' | 'tauri';

export interface Settings {
  /** Filename ID of the currently open script in the local scripts folder. */
  activeScriptId: string | null;
  fontSize: number;
  /** Background opacity, 20 to 100. */
  opacity: number;
  mirror: boolean;
  mode: FollowMode;
  source: SpeechSource;
  /** Selected microphone device name for the on-device recogniser, or null for system default. */
  microphone: string | null;
  wpm: number;
  hideFromCapture: boolean;
  hotkeys: HotkeyMap;
}

/** Legacy shape stored in localStorage before plain-file storage existed. */
export interface LegacySettings extends Partial<Settings> {
  script?: string;
}

export const SAMPLE_SCRIPT = `Welcome to Voice Prompter. This text follows your voice, so you can read it while looking at your camera.

[PAUSE]
Press Start and begin reading this paragraph out loud. The highlighted word is the next one you should say, and the text scrolls to keep it near the reading line.

If you skip a sentence, the prompter jumps ahead to where you are. If you ad-lib a few words, it waits for you to come back to the script.

Open Scripts to create, switch, or import your own presentation scripts. Markers in square brackets, like the one above, are shown on screen but are never matched against your voice.`;

export const DEFAULT_SETTINGS: Settings = {
  activeScriptId: null,
  fontSize: 34,
  opacity: 85,
  mirror: false,
  mode: 'voice',
  source: 'simulated',
  microphone: null,
  wpm: 130,
  hideFromCapture: false,
  hotkeys: { ...DEFAULT_HOTKEYS },
};

export const LEGACY_SETTINGS_KEY = 'voice-prompter.settings.v1';

export function defaultSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    source: isTauri() ? 'tauri' : 'simulated',
    hotkeys: { ...DEFAULT_HOTKEYS },
  };
}

function mergeHotkeys(raw: Partial<HotkeyMap> | undefined): HotkeyMap {
  const out: HotkeyMap = { ...DEFAULT_HOTKEYS };
  if (!raw) return out;
  for (const action of HOTKEY_ACTIONS) {
    const val = raw[action];
    if (typeof val === 'string' && val.trim()) out[action] = val.trim();
  }
  return out;
}

export function mergeSettings(raw: Partial<Settings> | null | undefined): Settings {
  const base = defaultSettings();
  if (!raw) return base;
  return {
    activeScriptId: typeof raw.activeScriptId === 'string' ? raw.activeScriptId : base.activeScriptId,
    fontSize: typeof raw.fontSize === 'number' ? raw.fontSize : base.fontSize,
    opacity: typeof raw.opacity === 'number' ? raw.opacity : base.opacity,
    mirror: typeof raw.mirror === 'boolean' ? raw.mirror : base.mirror,
    mode: raw.mode === 'wpm' || raw.mode === 'voice' ? raw.mode : base.mode,
    source: raw.source === 'tauri' || raw.source === 'simulated' || raw.source === 'webspeech' ? raw.source : base.source,
    microphone: typeof raw.microphone === 'string' && raw.microphone.trim() ? raw.microphone : null,
    wpm: typeof raw.wpm === 'number' ? raw.wpm : base.wpm,
    hideFromCapture: typeof raw.hideFromCapture === 'boolean' ? raw.hideFromCapture : base.hideFromCapture,
    hotkeys: mergeHotkeys(raw.hotkeys),
  };
}

export function readLegacyLocalSettings(): LegacySettings | null {
  try {
    const raw = localStorage.getItem(LEGACY_SETTINGS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LegacySettings;
  } catch {
    return null;
  }
}
