/** Icons only the features use, drawn with the rules of `src/ui/icons.ts`. */
import type { IconShape } from "@/ui/icons";

export const FEATURE_ICONS = {
  up: { s: "M10 5 15.5 12.5H4.5Z" },
  down: { s: "M10 15 4.5 7.5H15.5Z" },
  dots: { s: "M4 9H6V11H4ZM9 9H11V11H9ZM14 9H16V11H14Z" },
  replace: { h: "M2.5 4.5H12.5M2.5 15.5H9.5", s: "M13 6H15V11H18L14 16 10 11H13Z" },
  previous: { s: "M5 10 13 4.5V15.5Z" },
  next: { s: "M15 10 7 15.5V4.5Z" },
} satisfies Record<string, IconShape>;
export type FeatureIconName = keyof typeof FEATURE_ICONS;
