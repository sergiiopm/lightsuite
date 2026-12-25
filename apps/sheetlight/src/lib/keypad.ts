import { currentLocale } from "@/lib/locale";

/**
 * The decimal key of the numeric keypad. The layout of the keyboard gives a point or a comma, and a person who writes an
 * amount means the decimal mark, as in Excel. Without NumLock the same key is Delete.
 */
export const isKeypadDecimal = (event: { readonly code: string; readonly key: string; readonly ctrlKey: boolean; readonly altKey: boolean; readonly metaKey: boolean }): boolean =>
  event.code === "NumpadDecimal" && event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey;

/** Fields where numbers are written, or looked for as they are shown. In names, the point is a point. */
const FIELDS = "input[inputmode=decimal],input[data-numbers]";

/** For the fields of the dialogs. The grid and the editor have their own. */
export function typeKeypadDecimal(event: KeyboardEvent): void {
  if (!isKeypadDecimal(event) || !(event.target instanceof HTMLInputElement) || !event.target.matches(FIELDS)) return;
  event.preventDefault();
  // The only way that keeps the undo of the field and tells React.
  document.execCommand("insertText", false, currentLocale().decimal);
}
