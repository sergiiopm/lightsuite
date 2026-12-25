import { registerMessages } from "@/app/i18n";
import { en } from "./shell.en";
import { es } from "./shell.es";

declare module "@/app/i18n" {
  interface Messages { shell: typeof es }
}
registerMessages("shell", { es, en });
