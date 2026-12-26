import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { print: typeof es.print; lacks: typeof es.lacks }
}
registerMessages("print", { es: es.print, en: en.print as Record<string, string> });
registerMessages("lacks", { es: es.lacks, en: en.lacks as Record<string, string> });
