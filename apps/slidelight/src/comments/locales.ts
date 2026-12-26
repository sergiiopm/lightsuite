import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { comments: typeof es.comments }
}
registerMessages("comments", { es: es.comments, en: en.comments });
