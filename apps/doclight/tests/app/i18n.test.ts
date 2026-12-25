// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import "@/app/locales/common";
import { registerMessages, setLanguage, t, translate } from "@/app/i18n";
import { formatShortcut, matchesShortcut } from "@/app/shortcuts";
import { en } from "@/app/locales/common.en";
import { es } from "@/app/locales/common.es";

const press = (key: string, mods: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, ...mods });
  Object.defineProperty(event, "getModifierState", { value: () => false });
  return event;
};
afterEach(() => setLanguage("system"));

describe("i18n", () => {
  it("switches language and falls back to the key", () => {
    setLanguage("es");
    expect(t("common.cancel")).toBe("Cancelar");
    setLanguage("en");
    expect(t("common.cancel")).toBe("Cancel");
    expect(translate("nope.nothing")).toBe("nope.nothing");
  });
  it("fills parameters and picks the plural", () => {
    registerMessages("test", { es: { words: "{count} palabra|{count} palabras" }, en: { words: "{count} word|{count} words" } });
    setLanguage("es");
    expect(translate("test.words", { count: 1 })).toBe("1 palabra");
    expect(translate("test.words", { count: 20 })).toBe("20 palabras");
  });
  it("has every key in both languages", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(es).sort());
  });
});

describe("shortcuts", () => {
  it("shows key names in the interface language", () => {
    setLanguage("es");
    expect(formatShortcut("Mod+Shift+K")).toBe("Ctrl Mayús K");
    expect(formatShortcut("Mod++")).toBe("Ctrl +");
    setLanguage("en");
    expect(formatShortcut("Mod+Shift+K")).toBe("Ctrl Shift K");
  });
  it("matches the exact modifiers", () => {
    expect(matchesShortcut(press("k", { ctrlKey: true }), "Mod+K")).toBe(true);
    expect(matchesShortcut(press("K", { ctrlKey: true, shiftKey: true }), "Mod+K")).toBe(false);
    expect(matchesShortcut(press("K", { ctrlKey: true, shiftKey: true }), "Mod+Shift+K")).toBe(true);
    expect(matchesShortcut(press("+", { ctrlKey: true }), "Mod++")).toBe(true);
    expect(matchesShortcut(press("Enter", { ctrlKey: true }), "Mod+Enter")).toBe(true);
  });
});
