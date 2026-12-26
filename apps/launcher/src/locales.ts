import "@/app/locales/common";
import { registerMessages } from "@/app/i18n";
import { en } from "./locales.en";
import { es } from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { suite: typeof es }
}
registerMessages("suite", { es, en });
