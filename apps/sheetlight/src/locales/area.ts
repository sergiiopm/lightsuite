import { registerMessages } from "@/app/i18n";

/** Every text with its two languages side by side: [Spanish, English]. */
export type Texts = Record<string, readonly [es: string, en: string]>;

export function registerTexts(area: string, texts: Texts): void {
  const of = (at: 0 | 1) => Object.fromEntries(Object.entries(texts).map(([key, both]) => [key, both[at]]));
  registerMessages(area, { es: of(0), en: of(1) });
}

/** Options of a list whose label follows the language. */
export const option = <T>(value: T, label: () => string): { readonly value: T; readonly label: string } => ({
  value,
  get label() {
    return label();
  },
});
