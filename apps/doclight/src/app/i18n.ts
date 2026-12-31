/**
 * Interface text in Spanish and English, split by area so each feature owns its file.
 *
 *   // src/app/locales/tables.es.ts      export const es = { insert: "Insertar tabla" };
 *   // src/app/locales/tables.en.ts      export const en: typeof es = { insert: "Insert table" };
 *   declare module "@/app/i18n" { interface Messages { tables: typeof es } }
 *   registerMessages("tables", { es, en });
 *   t("tables.insert");
 *
 * Values may hold `{name}` parameters. "One word|{count} words" picks a form from `count`.
 */
import { useSyncExternalStore } from "react";

export type Language = "es" | "en";
export type LanguageChoice = Language | "system";
export type Catalog = Record<string, string>;
export type Params = Record<string, string | number>;

/** Areas by name. Each one adds itself through declaration merging. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Messages {}
export type MessageKey = {
  [Area in keyof Messages & string]: `${Area}.${keyof Messages[Area] & string}`;
}[keyof Messages & string];

const STORAGE = "doclight.language";
const catalogs: Record<Language, Map<string, string>> = { es: new Map(), en: new Map() };
const listeners = new Set<() => void>();

const system = (): Language =>
  typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("es") ? "es" : "en";

function readChoice(): LanguageChoice {
  try {
    const saved = localStorage.getItem(STORAGE);
    return saved === "es" || saved === "en" ? saved : "system";
  } catch {
    return "system";
  }
}

let choice = readChoice();
let current: Language = choice === "system" ? system() : choice;

export function registerMessages<T extends Catalog>(area: string, messages: { es: T; en: Record<keyof T, string> }): void {
  for (const language of ["es", "en"] as const) {
    for (const [key, text] of Object.entries(messages[language])) catalogs[language].set(`${area}.${key}`, text as string);
  }
}

export const getLanguage = (): Language => current;
export const getLanguageChoice = (): LanguageChoice => choice;

function use(next: LanguageChoice): void {
  choice = next;
  current = next === "system" ? system() : next;
  if (typeof document !== "undefined") document.documentElement.lang = current;
  for (const listener of listeners) listener();
}

export function setLanguage(next: LanguageChoice): void {
  try {
    if (next === "system") localStorage.removeItem(STORAGE);
    else localStorage.setItem(STORAGE, next);
  } catch {
    // Private storage: the choice lasts until the window closes.
  }
  use(next);
}
/** Chosen in another window. */
if (typeof window !== "undefined") window.addEventListener("storage", ({ key }) => {
  if (key === STORAGE) use(readChoice());
});

/** For keys that are only known at run time, such as command labels. Falls back to the key. */
export function translate(key: string, params?: Params): string {
  let text = catalogs[current].get(key) ?? catalogs.en.get(key) ?? key;
  if (!params) return text;
  if ("count" in params && text.includes("|")) {
    const [one, other] = text.split("|");
    text = Number(params.count) === 1 ? one : other;
  }
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : typeof value === "number" ? formatNumber(value) : value;
  });
}

export const t = (key: MessageKey, params?: Params): string => translate(key, params);

export const formatNumber = (value: number, options?: Intl.NumberFormatOptions): string => value.toLocaleString(current, options);

/** Day and time, such as "25 dic, 12:31". */
export const formatDate = (value: number): string =>
  new Date(value).toLocaleString(current, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Re-renders when the language changes. */
export const useLanguage = (): Language =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, getLanguage);
