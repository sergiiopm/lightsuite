import { invoke } from "@tauri-apps/api/core";
import type { CsvOptions } from "@/engine/contract";
import { isTauri } from "@/lib/is-tauri";
import type { FunctionsLanguage } from "@/lib/locale";

/**
 * User settings persisted in localStorage: theme, recent files, default font
 * and CSV defaults. Framework independent; React reads it through
 * `useSettings()` (src/hooks/use-settings.ts).
 */

/** "auto" is that of Windows. */
export type ThemePreference = "light" | "dark" | "auto";

/** How numbers and dates are written: as Windows says, or as in one of the two languages. */
export type RegionChoice = "system" | FunctionsLanguage;

export interface CsvDefaults {
  /** null = auto-detect when opening. */
  readonly delimiter: CsvOptions["delimiter"];
  readonly encoding: CsvOptions["encoding"];
  readonly decimal: CsvOptions["decimal"];
  /** Delimiter used when saving as CSV; null = the mark between lists of the region, as Excel. */
  readonly saveDelimiter: CsvOptions["delimiter"];
}

export interface AppSettings {
  readonly theme: ThemePreference;
  readonly recentFiles: ReadonlyArray<string>;
  readonly defaultFont: { readonly family: string; readonly size: number };
  readonly csv: CsvDefaults;
  readonly region: RegionChoice;
  /** Language of the names of the functions; null = that of the interface. */
  readonly functions: FunctionsLanguage | null;
}

/** Of a new installation. */
export const INITIAL_REGION: RegionChoice = "system";

export const MAX_RECENT_FILES = 12;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  recentFiles: [],
  defaultFont: { family: "Calibri", size: 11 },
  csv: { delimiter: null, encoding: null, decimal: null, saveDelimiter: null },
  region: INITIAL_REGION,
  functions: null,
};

const STORAGE_KEY = "sheetlight-settings";
/** Pre-settings key used by the scaffold's theme toggle. */
const LEGACY_THEME_KEY = "sheetlight-theme";

export type SettingsStorage = Pick<Storage, "getItem" | "setItem">;

function memoryStorage(): SettingsStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function defaultStorage(): SettingsStorage {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    // Access denied (privacy mode): fall back to memory.
  }
  return memoryStorage();
}

const DELIMITERS = new Set([",", ";", "\t", "|"]);
const ENCODINGS = new Set(["utf-8", "utf-8-bom", "utf-16le", "utf-16be", "windows-1252"]);

function pick<T>(value: unknown, allowed: Set<unknown>, fallback: T): T {
  return allowed.has(value) ? (value as T) : fallback;
}

/** Validates untrusted JSON into settings, field by field. */
export function parseSettings(raw: unknown, legacyTheme?: string | null): AppSettings {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // Until 1.1.0-beta.6 everybody had "system" saved, without having chosen it. It is not one of them now.
  const theme = pick<ThemePreference>(data.theme ?? legacyTheme, new Set(["light", "dark", "auto"]), DEFAULT_SETTINGS.theme);
  const recentFiles = Array.isArray(data.recentFiles)
    ? data.recentFiles.filter((p): p is string => typeof p === "string" && p.length > 0).slice(0, MAX_RECENT_FILES)
    : [];
  const font = (data.defaultFont && typeof data.defaultFont === "object" ? data.defaultFont : {}) as Record<string, unknown>;
  const size = typeof font.size === "number" && font.size >= 6 && font.size <= 72 ? font.size : DEFAULT_SETTINGS.defaultFont.size;
  const family = typeof font.family === "string" && font.family.trim() ? font.family.trim() : DEFAULT_SETTINGS.defaultFont.family;
  const csv = (data.csv && typeof data.csv === "object" ? data.csv : {}) as Record<string, unknown>;
  // Before there was a region, `;` was what everybody had without having chosen it.
  const unchosen = data.region === undefined && csv.saveDelimiter === ";";
  return {
    theme,
    recentFiles,
    defaultFont: { family, size },
    csv: {
      delimiter: pick(csv.delimiter, DELIMITERS, null),
      encoding: pick(csv.encoding, ENCODINGS, null),
      decimal: pick(csv.decimal, new Set([".", ","]), null),
      saveDelimiter: unchosen ? null : pick(csv.saveDelimiter, DELIMITERS, null),
    },
    region: pick(data.region, new Set(["system", "es", "en"]), INITIAL_REGION),
    functions: pick(data.functions, new Set(["es", "en"]), null),
  };
}

export function loadSettings(storage: SettingsStorage = defaultStorage()): AppSettings {
  let raw: unknown = null;
  try {
    const text = storage.getItem(STORAGE_KEY);
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  return parseSettings(raw, raw ? null : storage.getItem(LEGACY_THEME_KEY));
}

export function saveSettings(settings: AppSettings, storage: SettingsStorage = defaultStorage()): void {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Quota or access errors are not worth interrupting the user.
  }
}

function samePath(a: string, b: string): boolean {
  const normalize = (value: string) => value.replaceAll("/", "\\").toLowerCase();
  return normalize(a) === normalize(b);
}

/** Moves `path` to the front of the list (deduplicated case-insensitively, like Windows). */
export function withRecentFile(list: ReadonlyArray<string>, path: string, max = MAX_RECENT_FILES): string[] {
  return [path, ...list.filter((item) => !samePath(item, path))].slice(0, max);
}

export function withoutRecentFile(list: ReadonlyArray<string>, path: string): string[] {
  return list.filter((item) => !samePath(item, path));
}

export interface SettingsStore {
  get(): AppSettings;
  update(patch: Partial<AppSettings> | ((current: AppSettings) => Partial<AppSettings>)): void;
  addRecentFile(path: string): void;
  removeRecentFile(path: string): void;
  clearRecentFiles(): void;
  subscribe(listener: () => void): () => void;
}

/** Told of each change of the recent files. */
export type RecentCopy = (change: "add" | "forget" | "clear", path?: string) => void;

export function createSettingsStore(storage: SettingsStorage = defaultStorage(), copy?: RecentCopy): SettingsStore {
  let state = loadSettings(storage);
  const listeners = new Set<() => void>();
  const set = (next: AppSettings) => {
    state = next;
    saveSettings(state, storage);
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    update(patch) {
      const partial = typeof patch === "function" ? patch(state) : patch;
      set({ ...state, ...partial });
    },
    addRecentFile(path) {
      set({ ...state, recentFiles: withRecentFile(state.recentFiles, path) });
      copy?.("add", path);
    },
    removeRecentFile(path) {
      set({ ...state, recentFiles: withoutRecentFile(state.recentFiles, path) });
      copy?.("forget", path);
    },
    clearRecentFiles() {
      set({ ...state, recentFiles: [] });
      copy?.("clear");
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

let appSettings: SettingsStore | null = null;

/** `recent.json`, for the launcher of the suite. Failing to write it is not an error for the user. */
const copyRecent: RecentCopy = (change, path) => {
  if (isTauri()) void invoke(`${change}_recent`, { path }).catch(() => {});
};

/** The app-wide settings store (localStorage). */
export function getSettingsStore(): SettingsStore {
  appSettings ??= createSettingsStore(undefined, copyRecent);
  return appSettings;
}
