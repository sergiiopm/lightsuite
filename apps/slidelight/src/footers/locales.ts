import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { footers: typeof es.footers }
}
registerMessages("footers", { es: es.footers, en: en.footers });
