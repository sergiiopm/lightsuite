import { registerMessages } from "@/app/i18n";
import { en } from "./fonts.en";
import { es } from "./fonts.es";

declare module "@/app/i18n" {
  interface Messages { fonts: typeof es }
}
registerMessages("fonts", { es, en });
