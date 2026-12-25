import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { show: typeof es.show }
}
registerMessages("show", { es: es.show, en: en.show as Record<string, string> });
