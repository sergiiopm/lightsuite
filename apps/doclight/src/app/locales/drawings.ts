import { registerMessages } from "@/app/i18n";
import { en } from "./drawings.en";
import { es } from "./drawings.es";

declare module "@/app/i18n" {
  interface Messages { drawings: typeof es }
}
registerMessages("drawings", { es, en });
