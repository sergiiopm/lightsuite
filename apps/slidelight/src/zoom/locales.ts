import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { zoom: typeof es.zoom }
}
registerMessages("zoom", { es: es.zoom, en: en.zoom });
