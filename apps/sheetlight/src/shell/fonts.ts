/** Fonts offered by the bar, the format dialog and the options (common on Windows). */
export const FONT_FAMILIES: readonly string[] = [
  "Aptos", "Arial", "Calibri", "Cambria", "Candara", "Consolas", "Courier New", "Georgia", "Segoe UI", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana",
];

/** The list, with the current one first when it is not in it. */
export const familiesWith = (family: string): readonly string[] => (FONT_FAMILIES.includes(family) ? FONT_FAMILIES : [family, ...FONT_FAMILIES]);
