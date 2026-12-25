import { registerMessages } from "@/app/i18n";
import { en } from "./common.en";
import { es } from "./common.es";

declare module "@/app/i18n" {
  interface Messages { common: typeof es }
}
registerMessages("common", { es, en });
