/** How the window was left. Personal, so it is not in the file. */
import { createStore } from "@/app/store";

export interface Prefs {
  theme: "light" | "dark";
  /** The last color to highlight. */
  tint: string;
  /** Who signs the comments. */
  author: string;
}
const STORAGE = "prooflight.window";
const defaults: Prefs = { theme: "light", tint: "water", author: "" };
function read(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "{}") as Partial<Prefs>;
    // The first betas followed Windows, and left "system" here.
    return { ...defaults, ...saved, theme: saved.theme === "dark" ? "dark" : "light" };
  } catch {
    return defaults;
  }
}
export const prefs = createStore<Prefs>(read());
prefs.subscribe(() => {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(prefs.get()));
  } catch {
    // Private storage: it lasts until the window closes.
  }
});
export const setPrefs = (patch: Partial<Prefs>): void => prefs.set((value) => ({ ...value, ...patch }));

export const isDark = (): boolean => prefs.get().theme === "dark";
const apply = () => void (document.documentElement.dataset.theme = prefs.get().theme);
export function followTheme(): void {
  apply();
  prefs.subscribe(apply);
}
export const toggleTheme = (): void => setPrefs({ theme: isDark() ? "light" : "dark" });
