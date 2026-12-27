/** How the window was left. Personal, so it is not in the file. */
import { createStore } from "@/app/store";

export interface Prefs { theme: "light" | "dark"; script: boolean; /** A deck of others is seen as its script, when it has one of use. */ reading: boolean; spelling: boolean; /** The panel of comments, when there are any. */ comments: boolean; recentColors: string[]; recentFonts: string[] }
const STORAGE = "slidelight.window";
const defaults: Prefs = { theme: "light", script: true, reading: true, spelling: true, comments: false, recentColors: [], recentFonts: [] };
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

const push = (list: string[], item: string, limit: number) => [item, ...list.filter((other) => other !== item)].slice(0, limit);
export const rememberColor = (color: string): void => setPrefs({ recentColors: push(prefs.get().recentColors, color.toUpperCase(), 10) });
export const rememberFont = (font: string): void => setPrefs({ recentFonts: push(prefs.get().recentFonts, font, 5) });

export const isDark = (): boolean => prefs.get().theme === "dark";
const apply = () => void (document.documentElement.dataset.theme = prefs.get().theme);
export function followTheme(): void {
  apply();
  prefs.subscribe(apply);
}
export const toggleTheme = (): void => setPrefs({ theme: isDark() ? "light" : "dark" });
