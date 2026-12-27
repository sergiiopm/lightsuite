/** Icons of Prooflight on the grid of the suite, see Doclight's `ui/icons.ts`, and those it takes from there. */
import { ICONS as SHARED, type IconShape } from "@/ui/icons";

const { plus, minus, x, undo, redo, search, comment, mark } = SHARED;
export const ICONS = {
  plus, minus, x, undo, redo, search, comment, mark,
  join: { h: "M4.5 7.5V1.5H15.5V7.5M4.5 12.5V18.5H15.5V12.5", s: "M2 9H18V11H2Z" },
  out: { h: "M10.5 2.5H2.5V17.5H12.5V14", s: "M8 7H14V4L19 8.5 14 13V10H8Z" },
  shrink: { h: "M2.5 6V2.5H17.5V6M2.5 14V17.5H17.5V14", s: "M9 4H11V6H14L10 9.5 6 6H9ZM9 16H11V14H14L10 10.5 6 14H9Z" },
  word: { h: "M6 17.5H3.5V2.5H15.5V6", s: "M7 8H9.4L10.7 13.8 12 8H14L15.3 13.8 16.6 8H19L16.7 18H14.3L13 12.2 11.7 18H9.3Z" },
  sign: { h: "M2.5 17.5H17.5", s: "M13.5 1.5 17.5 5.5 8 15H4V11Z" },
  turnR: { h: "M3.5 8.5H11.5V18.5H3.5Z", s: "M13 11 9.5 6H12V5H7V3H14V6H16.5Z" },
  turnL: { h: "M8.5 8.5H16.5V18.5H8.5Z", s: "M7 11 10.5 6H8V5H13V3H6V6H3.5Z" },
  del: { h: "M4.5 2.5H15.5V17.5H4.5Z", k: "M7 7 13 13M13 7 7 13" },
  print: { h: "M5.5 7V2.5H14.5V7M5.5 15H2.5V7.5H17.5V15H14.5", s: "M6 12H14V18H6Z" },
  copy: { h: "M6.5 6V2.5H17.5V13.5H14", s: "M2 7H13V18H2Z" },
  strike: { h: "M4.5 4.5H15.5M4.5 15.5H11.5", s: "M2 9H18V11H2Z" },
  under: { h: "M5.5 3.5V10.5H14.5V3.5", s: "M3 14H17V16H3Z" },
  up: { s: "M10 5 16 13H4Z" }, down: { s: "M10 15 4 7H16Z" }, next: { s: "M7 4 14 10 7 16Z" }, prev: { s: "M13 4 6 10 13 16Z" },
  pages: { h: "M6.5 6V2.5H16.5V14.5H13", s: "M3 7H12V18H3Z" },
  list: { h: "M7.5 4.5H17.5M7.5 10.5H17.5M7.5 16.5H17.5", s: "M2 3H5V6H2ZM2 9H5V12H2ZM2 15H5V18H2Z" },
  again: { h: "M2.5 17.5H17.5", k: "M4 13C6 4 9 4 8.5 9 8 14 11 13 12.5 9 13 12 14.5 12 16.5 10" },
  drag: { h: "M10.5 2V18", s: "M2 10 7 5V15ZM19 10 14 5V15Z" },
  lock: { h: "M6.5 8V5.5A3.5 3.5 0 0 1 13.5 5.5V8", s: "M4 9H16V18H4Z" },
  scan: { h: "M2.5 6V2.5H6M14 2.5H17.5V6M17.5 14V17.5H14M6 17.5H2.5V14", s: "M5 9H15V11H5Z" },
  picture: SHARED.image,
} satisfies Record<string, IconShape>;
export type GlyphName = keyof typeof ICONS;
