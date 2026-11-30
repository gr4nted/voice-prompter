import { register, unregisterAll } from '@tauri-apps/plugin-global-shortcut';
import { isTauri } from './platform';

export type HotkeyAction = 'toggle' | 'back' | 'forward' | 'clickThrough' | 'hide';
export type HotkeyMap = Record<HotkeyAction, string>;

export const HOTKEY_ACTIONS: readonly HotkeyAction[] = ['toggle', 'back', 'forward', 'clickThrough', 'hide'];

export const HOTKEY_LABELS: Record<HotkeyAction, string> = {
  toggle: 'Start / pause',
  back: 'Previous sentence',
  forward: 'Next sentence',
  clickThrough: 'Click-through',
  hide: 'Hide / show',
};

/** Default global shortcuts: work while Zoom, Teams, PowerPoint or a browser has focus. */
export const DEFAULT_HOTKEYS: HotkeyMap = {
  toggle: 'CommandOrControl+Alt+Space',
  back: 'CommandOrControl+Alt+Left',
  forward: 'CommandOrControl+Alt+Right',
  clickThrough: 'CommandOrControl+Alt+C',
  hide: 'CommandOrControl+Alt+H',
};

export interface HotkeyRegistrationResult {
  bound: Set<HotkeyAction>;
  failed: HotkeyAction[];
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** Render a Tauri accelerator string cleanly for the current OS. */
export function formatAccelerator(combo: string): string {
  return combo
    .replaceAll('CommandOrControl', isMac ? 'Cmd' : 'Ctrl')
    .replaceAll('Control', 'Ctrl')
    .replaceAll('Command', 'Cmd')
    .replaceAll('Super', isMac ? 'Cmd' : 'Super');
}

const CODE_TO_KEY: Record<string, string> = {
  Space: 'Space',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Minus: '-',
  Equal: '=',
};

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
]);

/** Convert a KeyboardEvent captured in Settings into a Tauri accelerator string, or null if incomplete. */
export function eventToAccelerator(event: KeyboardEvent): string | null {
  if (MODIFIER_CODES.has(event.code)) return null;

  const mods: string[] = [];
  if (event.metaKey || event.ctrlKey) mods.push('CommandOrControl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');

  // Require at least one modifier so a presenter never accidentally binds a plain typing key.
  if (mods.length === 0) return null;

  let key: string | null = null;
  if (CODE_TO_KEY[event.code]) {
    key = CODE_TO_KEY[event.code] ?? null;
  } else if (/^Key[A-Z]$/.test(event.code)) {
    key = event.code.slice(3);
  } else if (/^Digit[0-9]$/.test(event.code)) {
    key = event.code.slice(5);
  } else if (/^F([1-9]|1[0-2])$/.test(event.code)) {
    key = event.code;
  }

  if (!key) return null;
  return [...mods, key].join('+');
}

function matchesAccelerator(event: KeyboardEvent, combo: string): boolean {
  const parts = combo.split('+').map((p) => p.trim());
  const key = parts.pop();
  if (!key) return false;

  const wantCmdOrCtrl = parts.includes('CommandOrControl') || parts.includes('Control') || parts.includes('Command');
  const wantAlt = parts.includes('Alt') || parts.includes('Option');
  const wantShift = parts.includes('Shift');

  if ((event.metaKey || event.ctrlKey) !== wantCmdOrCtrl) return false;
  if (event.altKey !== wantAlt) return false;
  if (event.shiftKey !== wantShift) return false;

  const expectedCode =
    Object.entries(CODE_TO_KEY).find(([, v]) => v.toLowerCase() === key.toLowerCase())?.[0] ??
    (/^[A-Z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^[0-9]$/.test(key) ? `Digit${key}` : key);

  return event.code === expectedCode;
}

let activeBrowserListener: ((event: KeyboardEvent) => void) | null = null;

/** Temporarily clear all registered shortcuts (used while recording a new shortcut in Settings). */
export async function clearHotkeys(): Promise<void> {
  if (activeBrowserListener) {
    window.removeEventListener('keydown', activeBrowserListener);
    activeBrowserListener = null;
  }
  if (isTauri()) {
    try {
      await unregisterAll();
    } catch {
      // Ignore cleanup errors when no shortcuts are registered.
    }
  }
}

export async function registerHotkeys(
  combos: HotkeyMap,
  handlers: Record<HotkeyAction, () => void>,
): Promise<HotkeyRegistrationResult> {
  await clearHotkeys();

  const bound = new Set<HotkeyAction>();
  const failed: HotkeyAction[] = [];

  if (!isTauri()) {
    // Plain browser during UI development: same combos, active while the page has focus.
    activeBrowserListener = (event: KeyboardEvent) => {
      for (const action of HOTKEY_ACTIONS) {
        if (matchesAccelerator(event, combos[action])) {
          event.preventDefault();
          handlers[action]();
          return;
        }
      }
    };
    window.addEventListener('keydown', activeBrowserListener);
    for (const action of HOTKEY_ACTIONS) bound.add(action);
    return { bound, failed };
  }

  for (const action of HOTKEY_ACTIONS) {
    const combo = combos[action];
    if (!combo) {
      failed.push(action);
      continue;
    }
    try {
      await register(combo, (event) => {
        if (event.state === 'Pressed') handlers[action]();
      });
      bound.add(action);
    } catch {
      failed.push(action);
    }
  }
  return { bound, failed };
}
