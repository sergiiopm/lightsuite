/**
 * The icons of the suite plus those of a spreadsheet, in the same language: 20 px grid,
 * hairline (`h`) for what is already there, solid ink (`s`, `k`) for what the tool does,
 * square corners. `@/ui/icons` points here, so the pieces of Doclight can draw them all.
 */
import { ICONS as SUITE, type IconShape } from "@doclight/ui/icons";

export type { IconShape };

export const ICONS = {
  ...SUITE,
  /** Over a bar with the color, so it leaves the lower part free. */
  bucket: { h: "M9.5 .5V3.5", s: "M9 2 14.5 7.5 9 13 3.5 7.5ZM9 4.2 5.7 7.5H12.3ZM17 7.5 18.5 11.5H15.5Z" },
  decMore: { h: "M6.5 5.5H10.5V13.5H6.5Z", s: "M2 12H4V14H2ZM14 6H16V8.5H18.5V10.5H16V13H14V10.5H11.9V8.5H14Z" },
  decLess: { h: "M6.5 5.5H10.5V13.5H6.5Z", s: "M2 12H4V14H2ZM12.5 8.5H18.5V10.5H12.5Z" },
  wrap: { h: "M2.5 3.5H17.5M2.5 16.5H6.5", k: "M2 10H16V16H12", s: "M13 12.5V19.5L8.5 16Z" },
  /** Cells of a column, and what their values paint in them. */
  rules: { h: "M2.5 2.5H17.5V17.5H2.5ZM2.5 7.5H17.5M2.5 12.5H17.5", s: "M3 3H9V7H3ZM3 8H15V12H3ZM3 13H12V17H3Z" },
  filter: { s: "M2 3H18L12 10V17L8 14.5V10Z" },
  filterOff: { h: "M2.5 3.5H17.5L11.5 10.5V13M2.5 3.5 8.5 10.5V15.5", k: "M12 12 18 18M18 12 12 18" },
  sort: { s: "M4 3H6V13H9L5 17.5 1 13H4ZM14 17H16V7H19L15 2.5 11 7H14Z" },
  sortAsc: { h: "M10.5 5.5H12.5M10.5 10.5H15.5M10.5 15.5H18.5", s: "M4 3H6V13H9L5 17.5 1 13H4Z" },
  sortDesc: { h: "M10.5 5.5H18.5M10.5 10.5H15.5M10.5 15.5H12.5", s: "M4 3H6V13H9L5 17.5 1 13H4Z" },
  sheet: { h: "M7.5 7.5V17.5M12.5 7.5V17.5M2.5 12.5H17.5M2.5 7.5V17.5H17.5V7.5", s: "M2 2H18V7H2Z" },
  freeze: { h: "M7.5 17.5H17.5V7.5M12.5 7.5V17.5M7.5 12.5H17.5", s: "M2 2H18V7H7V18H2Z" },
  chart: { h: "M2.5 2.5V17.5H18", s: "M5 9H8V16H5ZM10 4H13V16H10ZM15 7H18V16H15Z" },
  check: { k: "M3.5 10.5 8 15 16.5 5.5" },
  cross: { k: "M5 5 15 15M15 5 5 15" },
  expand: { s: "M5 8H15L10 13Z" },
  collapse: { s: "M5 12H15L10 7Z" },
  pencil: { h: "M2.5 17.5H17.5", s: "M12.5 2 16 5.5 7 14.5H3.5V11Z" },
  copy: { h: "M6.5 2.5H17.5V13.5H6.5Z", s: "M2 6H4V16H14V18H2Z" },
  painter: { h: "M17.5 5.5H19.5V9.5H10.5V11", s: "M3 3H17V8H3ZM9 11H12V18H9Z" },
  trash: { h: "M4.5 7V17.5H15.5V7M8.5 9.5V15M11.5 9.5V15", s: "M7 2H13V4H17V6H3V4H7Z" },
} satisfies Record<string, IconShape>;

export type IconName = keyof typeof ICONS;
