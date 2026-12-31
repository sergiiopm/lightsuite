/** Preferences of the person, not of the document. */
import { useSyncExternalStore } from "react";
import type { AutoCorrect } from "@/editor/core";

export type LengthUnit = "cm" | "in" | "pt";
export interface Settings {
  /** On comments and tracked changes. */
  author: string;
  initials: string;
  unit: LengthUnit;
  /** "auto" is that of Windows. */
  theme: "light" | "dark" | "auto";
  spellcheck: boolean;
  /** Only what was changed. The rest is as `AUTO_CORRECT` of the editor says. */
  autoCorrect: Partial<AutoCorrect>;
  /** Resolved comments stay beside the text. */
  showResolved: boolean;
}

const STORAGE = "doclight.settings";
const listeners = new Set<() => void>();
const usesInches = () => typeof navigator !== "undefined" && /-(US|LR|MM)$/i.test(navigator.language);
const defaults = (): Settings => ({
  author: "", initials: "", unit: usesInches() ? "in" : "cm", theme: "light", spellcheck: true, autoCorrect: {}, showResolved: false,
});

function read(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "{}") as Partial<Settings>;
    // Until 1.0.0-beta.8 everybody had "system" saved, without having chosen it.
    if ((saved.theme as string) === "system") delete saved.theme;
    return { ...defaults(), ...saved };
  } catch {
    return defaults();
  }
}
let settings = read();

export const getSettings = (): Settings => settings;

export function updateSettings(patch: Partial<Settings>): void {
  settings = { ...settings, ...patch };
  try {
    localStorage.setItem(STORAGE, JSON.stringify(settings));
  } catch {
    // Private storage: it lasts until the window closes.
  }
  for (const listener of listeners) listener();
}

/** Chosen in another window. */
if (typeof window !== "undefined") window.addEventListener("storage", ({ key }) => {
  if (key !== STORAGE) return;
  settings = read();
  for (const listener of listeners) listener();
});

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const useSettings = (): Settings => useSyncExternalStore(subscribeSettings, getSettings);

export const initialsOf = (name: string): string =>
  name.trim().split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 3).toLocaleUpperCase();

/** The signature while there is no name. */
export const UNSIGNED = "Doclight";

/** Author for `addComment` and for the `author` option of the editor. */
export function currentAuthor(): { name: string; initials: string } {
  const name = settings.author.trim() || UNSIGNED;
  return { name, initials: settings.initials.trim() || initialsOf(name) };
}
