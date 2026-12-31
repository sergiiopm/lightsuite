/** How the window was left: view, zoom, outline, colors used. Personal settings are in features/settings. */
import { createStore } from "@/app/store";
import type { ViewMode } from "@/layout";

export interface Prefs {
  zoom: number;
  view: ViewMode;
  /** `null`: open when the window has room for it. */
  outline: boolean | null;
  recentColors: string[];
  recentFonts: string[];
}
const STORAGE = "doclight.window";
const defaults: Prefs = { zoom: 1, view: "pages", outline: null, recentColors: [], recentFonts: [] };

function read(): Prefs {
  try {
    return { ...defaults, ...(JSON.parse(localStorage.getItem(STORAGE) ?? "{}") as Partial<Prefs>) };
  } catch {
    return defaults;
  }
}
export const prefs = createStore<Prefs>(read());
let isTheirs = false;
/** The colors and fonts used in another window. The zoom and the view are of each one. */
if (typeof window !== "undefined") window.addEventListener("storage", ({ key }) => {
  if (key !== STORAGE) return;
  const { recentColors, recentFonts } = read();
  isTheirs = true;
  prefs.set((value) => ({ ...value, recentColors, recentFonts }));
  isTheirs = false;
});
prefs.subscribe(() => {
  if (isTheirs) return;
  try {
    localStorage.setItem(STORAGE, JSON.stringify(prefs.get()));
  } catch {
    // Private storage: it lasts until the window closes.
  }
});
export const setPrefs = (patch: Partial<Prefs>): void => prefs.set((value) => ({ ...value, ...patch }));

const push = (list: string[], item: string, limit: number) => [item, ...list.filter((other) => other !== item)].slice(0, limit);
export const rememberColor = (color: string): void => setPrefs({ recentColors: push(prefs.get().recentColors, color.toUpperCase(), 8) });
export const rememberFont = (font: string): void => setPrefs({ recentFonts: push(prefs.get().recentFonts, font, 5) });

export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const clampZoom = (zoom: number): number => Math.min(3, Math.max(0.5, Math.round(zoom * 100) / 100));
export function stepZoom(direction: 1 | -1): void {
  const { zoom } = prefs.get();
  const next = direction > 0 ? ZOOM_STEPS.find((step) => step > zoom + 0.001) : ZOOM_STEPS.findLast((step) => step < zoom - 0.001);
  if (next) setPrefs({ zoom: next });
}
