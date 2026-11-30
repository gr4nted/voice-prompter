import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './platform';
import {
  LEGACY_SETTINGS_KEY,
  SAMPLE_SCRIPT,
  mergeSettings,
  readLegacyLocalSettings,
  type Settings,
} from './settings';

export interface ScriptItem {
  id: string;
  title: string;
  content: string;
  updatedAtMs: number;
}

const BROWSER_SCRIPTS_KEY = 'voice-prompter.scripts.v1';

function readBrowserScripts(): ScriptItem[] {
  try {
    const raw = localStorage.getItem(BROWSER_SCRIPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ScriptItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBrowserScripts(scripts: ScriptItem[]): void {
  try {
    localStorage.setItem(BROWSER_SCRIPTS_KEY, JSON.stringify(scripts));
  } catch {
    // Ignore storage quota errors in plain browser mode.
  }
}

function sanitizeBrowserTitle(raw: string): string {
  const cleaned = raw.trim().replace(/[/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ');
  return cleaned.slice(0, 80).trim() || 'Untitled';
}

/**
 * Local-first storage for scripts and settings.
 * In Tauri, writes plain `.txt`/`.md` files and `settings.json` into the app's local data folder.
 * In a plain browser (`npm run dev:ui`), falls back to `localStorage`.
 */
export const store = {
  async loadSettings(): Promise<Settings> {
    const legacy = readLegacyLocalSettings();
    if (!isTauri()) {
      return mergeSettings(legacy);
    }

    try {
      const json = await invoke<string | null>('load_settings');
      if (json) {
        return mergeSettings(JSON.parse(json) as Partial<Settings>);
      }
      // First run after migrating from localStorage: persist migrated settings to settings.json.
      const migrated = mergeSettings(legacy);
      await this.saveSettings(migrated);
      return migrated;
    } catch {
      return mergeSettings(legacy);
    }
  },

  async saveSettings(settings: Settings): Promise<void> {
    const json = JSON.stringify(settings);
    if (!isTauri()) {
      try {
        localStorage.setItem(LEGACY_SETTINGS_KEY, json);
      } catch {
        // Ignore storage errors in plain browser mode.
      }
      return;
    }
    await invoke('save_settings', { json });
  },

  async listScripts(): Promise<ScriptItem[]> {
    if (isTauri()) {
      const existing = await invoke<ScriptItem[]>('list_scripts');
      if (existing.length > 0) return existing;

      // Seed the scripts folder on first run (preserving any previously saved localStorage script).
      const legacyScript = readLegacyLocalSettings()?.script?.trim();
      const seeded = await this.saveScript('Welcome', legacyScript || SAMPLE_SCRIPT);
      return [seeded];
    }

    const existing = readBrowserScripts();
    if (existing.length > 0) {
      return existing.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    }
    const legacyScript = readLegacyLocalSettings()?.script?.trim();
    const seeded = await this.saveScript('Welcome', legacyScript || SAMPLE_SCRIPT);
    return [seeded];
  },

  async saveScript(title: string, content: string, existingId?: string | null): Promise<ScriptItem> {
    if (isTauri()) {
      return invoke<ScriptItem>('save_script', {
        title,
        content,
        existingId: existingId ?? null,
      });
    }

    const scripts = readBrowserScripts();
    const cleanTitle = sanitizeBrowserTitle(title);
    const id = existingId || `${cleanTitle}-${Date.now()}.txt`;
    const entry: ScriptItem = {
      id,
      title: cleanTitle,
      content,
      updatedAtMs: Date.now(),
    };
    const next = scripts.filter((s) => s.id !== id);
    next.unshift(entry);
    writeBrowserScripts(next);
    return entry;
  },

  async deleteScript(id: string): Promise<void> {
    if (isTauri()) {
      await invoke('delete_script', { id });
      return;
    }
    const next = readBrowserScripts().filter((s) => s.id !== id);
    writeBrowserScripts(next);
  },

  async getScriptsDir(): Promise<string | null> {
    if (!isTauri()) return null;
    try {
      return await invoke<string>('get_scripts_dir');
    } catch {
      return null;
    }
  },
};
