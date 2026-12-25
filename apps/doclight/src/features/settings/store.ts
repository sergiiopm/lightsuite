/** Preferences of the person, not of the document. */
import { useSyncExternalStore } from "react";

export type LengthUnit = "cm" | "in" | "pt";
export interface Settings {
  /** On comments and tracked changes. */
  author: string;
  initials: string;
  unit: LengthUnit;
  theme: "system" | "light" | "dark";
  spellcheck: boolean;
  /** Resolved comments stay beside the text. */
  showResolved: boolean;
}

const STORAGE = "doclight.settings";
const listeners = new Set<() => void>();
const usesInches = () => typeof navigator !== "undefined" && /-(US|LR|MM)$/i.test(navigator.language);
const defaults = (): Settings => ({
  author: "", initials: "", unit: usesInches() ? "in" : "cm", theme: "system", spellcheck: true, showResolved: false,
});

function read(): Settings {
  try {
    return { ...defaults(), ...(JSON.parse(localStorage.getItem(STORAGE) ?? "{}") as Partial<Settings>) };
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

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const useSettings = (): Settings => useSyncExternalStore(subscribeSettings, getSettings);

export const initialsOf = (name: string): string =>
  name.trim().split(/\s+/).map((word) => word[0] ?? "").join("").slice(0, 3).toLocaleUpperCase();

/** Author for `addComment` and for the `author` option of the editor. */
export function currentAuthor(): { name: string; initials: string } {
  const name = settings.author.trim() || "Doclight";
  return { name, initials: settings.initials.trim() || initialsOf(name) };
}
