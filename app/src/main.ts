import './styles.css';
import { invoke } from '@tauri-apps/api/core';
import {
  clearHotkeys,
  DEFAULT_HOTKEYS,
  eventToAccelerator,
  formatAccelerator,
  HOTKEY_ACTIONS,
  HOTKEY_LABELS,
  registerHotkeys,
  type HotkeyAction,
} from './hotkeys';
import { isTauri, win } from './platform';
import { PrompterView } from './prompter';
import { Session } from './session';
import { defaultSettings, type FollowMode, type Settings, type SpeechSource } from './settings';
import { store, type ScriptItem } from './store';

const $ = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

let settings: Settings = defaultSettings();
let scripts: ScriptItem[] = [];
let activeScript: ScriptItem | null = null;
let boundHotkeys = new Set<HotkeyAction>();
let failedHotkeys = new Set<HotkeyAction>();
let recordingAction: HotkeyAction | null = null;

const persist = (): void => {
  void store.saveSettings(settings).catch((error) => {
    setStatus(`Could not save settings: ${error instanceof Error ? error.message : String(error)}`);
  });
};

const viewport = $<HTMLElement>('viewport');
const status = $<HTMLElement>('status');
const toggleButton = $<HTMLButtonElement>('btn-toggle');
const backButton = $<HTMLButtonElement>('btn-back');
const forwardButton = $<HTMLButtonElement>('btn-forward');
const mirrorButton = $<HTMLButtonElement>('btn-mirror');
const clickThroughButton = $<HTMLButtonElement>('btn-click-through');
const opacity = $<HTMLInputElement>('opacity');
const settingsPanel = $<HTMLElement>('settings');
const editorPanel = $<HTMLElement>('editor');
const scriptList = $<HTMLSelectElement>('script-list');
const scriptTitle = $<HTMLInputElement>('script-title');
const scriptText = $<HTMLTextAreaElement>('script-text');
const scriptImportInput = $<HTMLInputElement>('script-import');
const deleteScriptButton = $<HTMLButtonElement>('btn-script-delete');
const scriptsHint = $<HTMLElement>('scripts-hint');
const micRow = $<HTMLElement>('mic-row');
const micSelect = $<HTMLSelectElement>('set-mic');
const hotkeyList = $<HTMLElement>('hotkey-list');

const setStatus = (message: string): void => {
  status.textContent = message;
};

const view = new PrompterView(viewport, $('script'), (index) => session.seek(index));
const session = new Session(
  view,
  {
    onRunning: (running) => {
      toggleButton.textContent = running ? 'Pause' : 'Start';
      toggleButton.classList.toggle('active', running);
    },
    onStatus: setStatus,
  },
  () => settings,
);

/* ---- appearance ---- */

function applyAppearance(): void {
  const root = document.documentElement.style;
  root.setProperty('--font-size', `${settings.fontSize}px`);
  root.setProperty('--bg-alpha', String(settings.opacity / 100));
  viewport.classList.toggle('mirror', settings.mirror);
  mirrorButton.classList.toggle('active', settings.mirror);
  opacity.value = String(settings.opacity);
  view.refresh();
}

$('btn-smaller').addEventListener('click', () => {
  settings.fontSize = Math.max(16, settings.fontSize - 2);
  persist();
  applyAppearance();
});
$('btn-larger').addEventListener('click', () => {
  settings.fontSize = Math.min(96, settings.fontSize + 2);
  persist();
  applyAppearance();
});
opacity.addEventListener('input', () => {
  settings.opacity = Number(opacity.value);
  persist();
  applyAppearance();
});
mirrorButton.addEventListener('click', () => {
  settings.mirror = !settings.mirror;
  persist();
  applyAppearance();
});

/* ---- window behaviour ---- */

let clickThrough = false;
async function toggleClickThrough(): Promise<void> {
  if (!clickThrough && isTauri() && !boundHotkeys.has('clickThrough')) {
    setStatus('Cannot enable click-through: its hotkey is unbound. Rebind it in Settings first.');
    return;
  }
  clickThrough = !clickThrough;
  await win.setClickThrough(clickThrough);
  clickThroughButton.classList.toggle('active', clickThrough);
  const combo = formatAccelerator(settings.hotkeys.clickThrough);
  setStatus(clickThrough ? `Click-through on. Press ${combo} to turn it off.` : 'Click-through off');
}
clickThroughButton.addEventListener('click', () => void toggleClickThrough());

async function toggleVisible(): Promise<void> {
  if (await win.isVisible()) await win.hide();
  else await win.show();
}

$('grip').addEventListener('mousedown', () => void win.startResize());
window.addEventListener('resize', () => view.refresh());

/* ---- transport ---- */

toggleButton.addEventListener('click', () => void session.toggle());
backButton.addEventListener('click', () => session.back());
forwardButton.addEventListener('click', () => session.forward());

/* ---- hotkeys ---- */

const hotkeyHandlers: Record<HotkeyAction, () => void> = {
  toggle: () => void session.toggle(),
  back: () => session.back(),
  forward: () => session.forward(),
  clickThrough: () => void toggleClickThrough(),
  hide: () => void toggleVisible(),
};

function updateHotkeyTooltips(): void {
  toggleButton.title = `Start or pause (${formatAccelerator(settings.hotkeys.toggle)})`;
  backButton.title = `Back one sentence (${formatAccelerator(settings.hotkeys.back)})`;
  forwardButton.title = `Forward one sentence (${formatAccelerator(settings.hotkeys.forward)})`;
  clickThroughButton.title = `Click-through (${formatAccelerator(settings.hotkeys.clickThrough)} turns it off)`;
}

function renderHotkeyControls(): void {
  hotkeyList.textContent = '';
  for (const action of HOTKEY_ACTIONS) {
    const row = document.createElement('div');
    row.className = 'hotkey-row';

    const label = document.createElement('span');
    label.textContent = HOTKEY_LABELS[action];

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hotkey-btn';
    if (recordingAction === action) {
      btn.textContent = 'Press keys…';
      btn.classList.add('active');
    } else {
      btn.textContent = formatAccelerator(settings.hotkeys[action]);
      if (failedHotkeys.has(action)) {
        btn.classList.add('failed');
        btn.title = 'This shortcut conflicted with another app or OS shortcut — click to rebind.';
      }
    }
    btn.addEventListener('click', () => void startRecordingHotkey(action));

    row.append(label, btn);
    hotkeyList.append(row);
  }
}

async function applyHotkeys(notifyErrors = true): Promise<void> {
  const result = await registerHotkeys(settings.hotkeys, hotkeyHandlers);
  boundHotkeys = result.bound;
  failedHotkeys = new Set(result.failed);
  updateHotkeyTooltips();
  renderHotkeyControls();
  if (notifyErrors && result.failed.length > 0) {
    const names = result.failed.map((a) => `${HOTKEY_LABELS[a]} (${formatAccelerator(settings.hotkeys[a])})`);
    setStatus(`Hotkey conflict: ${names.join(', ')} — rebind in Settings`);
  }
}

async function startRecordingHotkey(action: HotkeyAction): Promise<void> {
  recordingAction = action;
  await clearHotkeys();
  renderHotkeyControls();
}

async function finishRecordingHotkey(combo: string | null): Promise<void> {
  const action = recordingAction;
  if (!action) return;
  recordingAction = null;

  if (combo) {
    const duplicate = HOTKEY_ACTIONS.find((a) => a !== action && settings.hotkeys[a] === combo);
    if (duplicate) {
      setStatus(`${formatAccelerator(combo)} is already used by ${HOTKEY_LABELS[duplicate]}`);
    } else {
      settings.hotkeys[action] = combo;
      persist();
      setStatus(`${HOTKEY_LABELS[action]} set to ${formatAccelerator(combo)}`);
    }
  }
  await applyHotkeys(true);
}

window.addEventListener(
  'keydown',
  (event) => {
    if (!recordingAction) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.code === 'Escape') {
      void finishRecordingHotkey(null);
      return;
    }
    const combo = eventToAccelerator(event);
    if (combo) void finishRecordingHotkey(combo);
  },
  true,
);

$('btn-hotkeys-reset').addEventListener('click', () => {
  recordingAction = null;
  settings.hotkeys = { ...DEFAULT_HOTKEYS };
  persist();
  void applyHotkeys(true).then(() => {
    if (failedHotkeys.size === 0) setStatus('Hotkeys reset to defaults');
  });
});

/* ---- microphones ---- */

async function refreshMicrophones(): Promise<void> {
  if (!isTauri()) {
    micRow.hidden = true;
    return;
  }
  micRow.hidden = false;
  try {
    const devices = await invoke<string[]>('list_microphones');
    micSelect.textContent = '';

    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = devices[0] ? `System default (${devices[0]})` : 'System default';
    micSelect.append(defaultOpt);

    for (const name of devices) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      micSelect.append(opt);
    }

    if (settings.microphone && !devices.includes(settings.microphone)) {
      const missingOpt = document.createElement('option');
      missingOpt.value = settings.microphone;
      missingOpt.textContent = `${settings.microphone} (disconnected)`;
      micSelect.append(missingOpt);
    }
    micSelect.value = settings.microphone ?? '';
  } catch (error) {
    setStatus(`Could not list microphones: ${error instanceof Error ? error.message : String(error)}`);
  }
}

micSelect.addEventListener('change', () => {
  void session.pause();
  settings.microphone = micSelect.value || null;
  persist();
});
$('btn-mic-refresh').addEventListener('click', () => void refreshMicrophones());

/* ---- scripts library & editor ---- */

function renderScriptList(): void {
  scriptList.textContent = '';
  for (const item of scripts) {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = item.title;
    scriptList.append(opt);
  }
  if (activeScript) {
    scriptList.value = activeScript.id;
    scriptTitle.value = activeScript.title;
    scriptText.value = activeScript.content;
  } else {
    scriptTitle.value = '';
    scriptText.value = '';
  }
  deleteScriptButton.disabled = scripts.length <= 1;
}

async function selectScript(item: ScriptItem, saveSelection = true): Promise<void> {
  activeScript = item;
  settings.activeScriptId = item.id;
  if (saveSelection) persist();
  renderScriptList();
  await session.loadScript(item.content);
  setStatus(`${item.title} · ${status.textContent ?? ''}`);
}

async function refreshScripts(preferredId?: string | null): Promise<void> {
  scripts = await store.listScripts();
  const targetId = preferredId ?? activeScript?.id ?? settings.activeScriptId;
  const match = scripts.find((s) => s.id === targetId) ?? scripts[0] ?? null;
  if (match) {
    await selectScript(match, match.id !== settings.activeScriptId);
  } else {
    activeScript = null;
    renderScriptList();
    await session.loadScript('');
  }
}

$('btn-edit').addEventListener('click', () => {
  void (async () => {
    if (recordingAction) await finishRecordingHotkey(null);
    settingsPanel.hidden = true;
    const opening = editorPanel.hidden;
    editorPanel.hidden = !opening;
    if (opening) {
      // Refresh from disk so any .txt/.md files added externally appear immediately.
      scripts = await store.listScripts();
      const current = scripts.find((s) => s.id === activeScript?.id) ?? scripts[0] ?? null;
      if (current) activeScript = current;
      renderScriptList();
      scriptText.focus();
    }
  })();
});

$('btn-editor-close').addEventListener('click', () => {
  editorPanel.hidden = true;
});

scriptList.addEventListener('change', () => {
  const chosen = scripts.find((s) => s.id === scriptList.value);
  if (chosen) void selectScript(chosen);
});

$('btn-script-new').addEventListener('click', () => {
  void (async () => {
    try {
      const created = await store.saveScript('Untitled', '');
      await refreshScripts(created.id);
      scriptTitle.focus();
      scriptTitle.select();
    } catch (error) {
      setStatus(`Could not create script: ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
});

$('btn-editor-save').addEventListener('click', () => {
  void (async () => {
    try {
      const saved = await store.saveScript(
        scriptTitle.value.trim() || 'Untitled',
        scriptText.value,
        activeScript?.id ?? null,
      );
      editorPanel.hidden = true;
      await refreshScripts(saved.id);
    } catch (error) {
      setStatus(`Could not save script: ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
});

deleteScriptButton.addEventListener('click', () => {
  void (async () => {
    if (!activeScript || scripts.length <= 1) return;
    try {
      const deletingId = activeScript.id;
      const fallback = scripts.find((s) => s.id !== deletingId)?.id ?? null;
      await store.deleteScript(deletingId);
      await refreshScripts(fallback);
    } catch (error) {
      setStatus(`Could not delete script: ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
});

$('btn-script-import').addEventListener('click', () => {
  scriptImportInput.value = '';
  scriptImportInput.click();
});

scriptImportInput.addEventListener('change', () => {
  void (async () => {
    const file = scriptImportInput.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const title = file.name.replace(/\.(txt|md)$/i, '') || 'Imported Script';
      const saved = await store.saveScript(title, content);
      await refreshScripts(saved.id);
      setStatus(`Imported "${saved.title}"`);
    } catch (error) {
      setStatus(`Could not import file: ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
});

$('btn-script-export').addEventListener('click', () => {
  const title = (scriptTitle.value.trim() || activeScript?.title || 'script').replace(/[/\\:*?"<>|]/g, '-');
  const blob = new Blob([scriptText.value], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title}.txt`;
  link.click();
  URL.revokeObjectURL(url);
  setStatus(`Exported "${title}.txt"`);
});

/* ---- settings ---- */

const modeSelect = $<HTMLSelectElement>('set-mode');
const sourceSelect = $<HTMLSelectElement>('set-source');
const wpmInput = $<HTMLInputElement>('set-wpm');
const captureBox = $<HTMLInputElement>('set-capture');

$('btn-settings').addEventListener('click', () => {
  void (async () => {
    editorPanel.hidden = true;
    const opening = settingsPanel.hidden;
    if (!opening && recordingAction) await finishRecordingHotkey(null);
    settingsPanel.hidden = !opening;
    if (opening) {
      renderHotkeyControls();
      await refreshMicrophones();
    }
  })();
});
$('btn-settings-close').addEventListener('click', () => {
  void (async () => {
    if (recordingAction) await finishRecordingHotkey(null);
    settingsPanel.hidden = true;
  })();
});
modeSelect.addEventListener('change', () => {
  void session.pause();
  settings.mode = modeSelect.value as FollowMode;
  persist();
});
sourceSelect.addEventListener('change', () => {
  void session.pause();
  settings.source = sourceSelect.value as SpeechSource;
  persist();
});
wpmInput.addEventListener('change', () => {
  settings.wpm = Math.min(260, Math.max(60, Number(wpmInput.value) || 130));
  wpmInput.value = String(settings.wpm);
  persist();
});
captureBox.addEventListener('change', () => {
  settings.hideFromCapture = captureBox.checked;
  persist();
  void win.setContentProtected(settings.hideFromCapture);
});

/* ---- start up ---- */

async function bootstrap(): Promise<void> {
  settings = await store.loadSettings();
  modeSelect.value = settings.mode;
  sourceSelect.value = settings.source;
  wpmInput.value = String(settings.wpm);
  captureBox.checked = settings.hideFromCapture;
  applyAppearance();
  void win.setContentProtected(settings.hideFromCapture);

  const dir = await store.getScriptsDir();
  if (dir) {
    scriptsHint.textContent = `Stored locally as plain files in ${dir}`;
  }

  await refreshScripts(settings.activeScriptId);
  await refreshMicrophones();
  await applyHotkeys(true);
}

void bootstrap();
