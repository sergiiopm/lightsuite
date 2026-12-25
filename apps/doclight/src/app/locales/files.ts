import { registerMessages } from "@/app/i18n";
import { en } from "./files.en";
import { es } from "./files.es";

declare module "@/app/i18n" {
  interface Messages { files: typeof es }
}
registerMessages("files", { es, en });
