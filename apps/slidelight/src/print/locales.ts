import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { print: typeof es.print }
}
registerMessages("print", { es: es.print, en: en.print as Record<string, string> });
