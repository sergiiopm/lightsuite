import { registerMessages } from "@/app/i18n";
import { en } from "./output.en";
import { es } from "./output.es";

declare module "@/app/i18n" {
  interface Messages { output: typeof es }
}
registerMessages("output", { es, en });
