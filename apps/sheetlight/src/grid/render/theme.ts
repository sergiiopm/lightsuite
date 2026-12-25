/**
 * Visual constants of the grid. Sizes are CSS px at zoom 100% unless noted.
 * Colors are concrete (canvas needs them): the neutral ones of the suite, in
 * `ui/tokens.css` of Doclight. The selection is ink, never an accent.
 */
export interface GridTheme {
  readonly name: "light" | "dark";
  readonly background: string;
  readonly gridline: string;
  readonly placeholder: string;
  readonly headerBg: string;
  readonly headerText: string;
  readonly headerLine: string;
  readonly headerFont: string;
  readonly headerFontSizePx: number;
  readonly headerHeight: number;
  readonly hiddenMarker: string;
  readonly frozenLine: string;
  readonly defaultFontFamily: string;
  readonly defaultFontSizePt: number;
  readonly defaultTextColor: string;
  readonly cellPaddingX: number;
  readonly cellPaddingY: number;
  readonly selectionFill: string;
  readonly selectionBorder: string;
  readonly headerSelectedBg: string;
  readonly headerSelectedText: string;
  readonly headerSelectedLine: string;
  readonly headerAllSelectedBg: string;
  readonly fillHandleRing: string;
  readonly fillPreview: string;
  readonly resizeGuide: string;
  readonly marquee: string;
  readonly filterButtonBg: string;
  readonly filterButtonBorder: string;
  readonly filterButtonGlyph: string;
  readonly filterActiveGlyph: string;
  readonly overlayHostBg: string;
}

const FONT = 'Calibri, Carlito, "Segoe UI", sans-serif';
const HEADER_FONT = '"Schibsted Grotesk", "Segoe UI", sans-serif';

export const LIGHT_THEME: GridTheme = {
  name: "light",
  background: "#ffffff",
  gridline: "#e6e7e9",
  placeholder: "#f0f1f2",
  headerBg: "#f7f7f8",
  headerText: "#5b5e63",
  headerLine: "#d9dbde",
  headerFont: HEADER_FONT,
  headerFontSizePx: 11,
  headerHeight: 20,
  hiddenMarker: "#5b5e63",
  frozenLine: "#9a9ea5",
  defaultFontFamily: FONT,
  defaultFontSizePt: 11,
  defaultTextColor: "#000000",
  cellPaddingX: 3,
  cellPaddingY: 2,
  selectionFill: "rgba(23, 24, 26, 0.08)",
  selectionBorder: "#17181a",
  headerSelectedBg: "#dcdee1",
  headerSelectedText: "#17181a",
  headerSelectedLine: "#17181a",
  headerAllSelectedBg: "#cfd1d5",
  fillHandleRing: "#ffffff",
  fillPreview: "#5b5e63",
  resizeGuide: "#17181a",
  marquee: "#17181a",
  filterButtonBg: "#ffffff",
  filterButtonBorder: "#9a9ea5",
  filterButtonGlyph: "#5b5e63",
  filterActiveGlyph: "#17181a",
  overlayHostBg: "transparent",
};

export const DARK_THEME: GridTheme = {
  name: "dark",
  background: "#1f2124",
  gridline: "#2e3035",
  placeholder: "#26282c",
  headerBg: "#1a1b1e",
  headerText: "#a7abb2",
  headerLine: "#33363b",
  headerFont: HEADER_FONT,
  headerFontSizePx: 11,
  headerHeight: 20,
  hiddenMarker: "#a7abb2",
  frozenLine: "#6b6f76",
  defaultFontFamily: FONT,
  defaultFontSizePt: 11,
  defaultTextColor: "#eeeff1",
  cellPaddingX: 3,
  cellPaddingY: 2,
  selectionFill: "rgba(238, 239, 241, 0.12)",
  selectionBorder: "#eeeff1",
  headerSelectedBg: "#3b3e44",
  headerSelectedText: "#eeeff1",
  headerSelectedLine: "#eeeff1",
  headerAllSelectedBg: "#4a4e55",
  fillHandleRing: "#1f2124",
  fillPreview: "#a7abb2",
  resizeGuide: "#eeeff1",
  marquee: "#eeeff1",
  filterButtonBg: "#26282c",
  filterButtonBorder: "#6b6f76",
  filterButtonGlyph: "#a7abb2",
  filterActiveGlyph: "#eeeff1",
  overlayHostBg: "transparent",
};

/** Theme matching the app (`data-theme` on `<html>`, see `src/lib/theme.ts`). */
export function currentAppTheme(): GridTheme {
  if (typeof document === "undefined") return LIGHT_THEME;
  return document.documentElement.dataset.theme === "dark" ? DARK_THEME : LIGHT_THEME;
}
