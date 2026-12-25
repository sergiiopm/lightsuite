/** Shortcuts written as "Mod+Shift+K": shown in the user's language and matched against key events. */
import { getLanguage } from "@/app/i18n";

const NAMES: Record<"es" | "en", Record<string, string>> = {
  es: {
    Mod: "Ctrl", Shift: "Mayús", Alt: "Alt", Enter: "Intro", Space: "Espacio", Escape: "Esc", Delete: "Supr", Backspace: "Retroceso",
    PageUp: "Re Pág", PageDown: "Av Pág", Home: "Inicio", End: "Fin", ArrowUp: "Arriba", ArrowDown: "Abajo",
  },
  en: {
    Mod: "Ctrl", Escape: "Esc", Delete: "Del", PageUp: "Page Up", PageDown: "Page Down", ArrowUp: "Up", ArrowDown: "Down",
  },
};

const split = (shortcut: string) => shortcut.replace(/\+\+$/, "+Plus").split("+").map((key) => (key === "Plus" ? "+" : key));

export function formatShortcut(shortcut: string): string {
  const names = NAMES[getLanguage()];
  return split(shortcut).map((key) => names[key] ?? key).join(" ");
}

export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const keys = split(shortcut);
  const key = keys.pop()!;
  const has = (name: string) => keys.includes(name);
  // AltGr is Ctrl+Alt on Windows, and it types characters.
  if (event.getModifierState("AltGraph")) return false;
  if (has("Mod") !== (event.ctrlKey || event.metaKey) || has("Alt") !== event.altKey) return false;
  // The key of a symbol already says whether Shift was needed.
  if ((/^[a-z0-9]$/i.test(key) || key.length > 1) && has("Shift") !== event.shiftKey) return false;
  if (key === "Space") return event.key === " ";
  if (/^\d$/.test(key)) return event.key === key || event.code === `Digit${key}`;
  return event.key.toLowerCase() === key.toLowerCase();
}
