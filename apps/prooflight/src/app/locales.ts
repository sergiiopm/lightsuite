import "@/app/locales/common";
import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { app: typeof es.app; files: typeof es.files; error: typeof es.error; words: typeof es.words; why: typeof es.why; read: typeof es.read; find: typeof es.find; lost: typeof es.lost; table: typeof es.table; shrink: typeof es.shrink; make: typeof es.make; mark: typeof es.mark; sign: typeof es.sign; scan: typeof es.scan; word: typeof es.word }
}
for (const area of ["app", "files", "error", "words", "why", "read", "find", "lost", "table", "shrink", "make", "mark", "sign", "scan", "word"] as const) registerMessages(area, { es: es[area], en: en[area] as Record<string, string> });
