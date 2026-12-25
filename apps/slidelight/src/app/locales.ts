import "@/app/locales/common";
import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages {
    app: typeof es.app; script: typeof es.script; stage: typeof es.stage; files: typeof es.files; error: typeof es.error; words: typeof es.words; sections: typeof es.sections;
  }
}
for (const area of ["app", "script", "stage", "files", "error", "words", "sections"] as const) {
  registerMessages(area, { es: es[area], en: en[area] as Record<string, string> });
}
