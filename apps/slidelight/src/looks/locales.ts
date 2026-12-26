import { registerMessages } from "@/app/i18n";
import * as en from "./locales.en";
import * as es from "./locales.es";

declare module "@/app/i18n" {
  interface Messages { pictures: typeof es.pictures; looks: typeof es.looks; layouts: typeof es.layouts }
}
for (const area of ["pictures", "looks", "layouts"] as const) registerMessages(area, { es: es[area], en: en[area] as Record<string, string> });
