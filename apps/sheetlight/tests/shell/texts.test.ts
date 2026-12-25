import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { setLanguage, t, translate } from "@/app/i18n";
import { FUNCTIONS } from "@/editor/functions";
import { NUMBER_FORMAT_PRESETS } from "@/lib/number-formats";
import { engineMessage } from "@/locales/engine";
import { FUNCTIONS_EN } from "@/locales/functions.en";

afterEach(() => setLanguage("es"));

describe("texts in Spanish and English", () => {
  it("changes every label with the language", () => {
    expect(t("cmd.file.save")).toBe("Guardar");
    setLanguage("en");
    expect(t("cmd.file.save")).toBe("Save");
    expect(translate(`cmd.${NUMBER_FORMAT_PRESETS[2].command}`)).toBe("Currency");
  });

  it("has the English help of every function, with the same optional and repeating arguments", () => {
    const shape = () => FUNCTIONS.map((f) => [f.name, f.args.map((a) => `${a.optional ? "?" : ""}${a.repeating ? "+" : ""}`)]);
    const spanish = shape();
    setLanguage("en");
    expect(shape()).toEqual(spanish);
    expect(FUNCTIONS.filter((f) => !FUNCTIONS_EN[f.name]).map((f) => f.name)).toEqual([]);
    expect(Object.keys(FUNCTIONS_EN)).toHaveLength(FUNCTIONS.length);
    expect(FUNCTIONS.flatMap((f) => f.args).filter((a) => !a.name || !a.description)).toEqual([]);
  });

  it("translates the messages of the engine, also those with a detail", () => {
    expect(engineMessage("«Historial» es un nombre reservado.")).toBe('"Historial" es un nombre reservado.');
    setLanguage("en");
    expect(engineMessage("La hoja no existe.")).toBe("The sheet does not exist.");
    expect(engineMessage("No se pudo guardar el archivo: disk $& full")).toBe("The file could not be saved: disk $& full");
    expect(engineMessage("Something new")).toBe("Something new");
  });

  it("knows every message the native code can show", () => {
    const root = path.resolve(import.meta.dirname, "../../src-tauri/src");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".rs") && !/tests?\.rs$/.test(f));
    setLanguage("en");
    const missing = files.flatMap((file) => {
      const code = readFileSync(path.join(root, file), "utf8").split("#[cfg(test)]")[0];
      // Sentences only: they begin with a capital letter and end with a full stop, a detail or the list of characters.
      return [...code.matchAll(/"((?:[A-ZÁÉÍÓÚ«])[^"\n]* [^"\n]*(?:\.|\{\w+\}|\] :))"/g)]
        .map((match) => match[1].replace(/\\\\/g, "\\").replace(/\{\w+\}/g, "{e}"))
        .filter((text) => /[áéíóúñ«]|\b(no|de|la|el|es|una?)\b/i.test(text) && engineMessage(text) === text)
        .map((text) => `${file}: ${text}`);
    });
    expect(missing).toEqual([]);
  });
});
