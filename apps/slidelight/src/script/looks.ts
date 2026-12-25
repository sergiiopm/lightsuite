/**
 * What is behind the keys that letters carry, as the engine tells it. A key says the same in every deck, so there is
 * one list for all. See `crates/pptx/src/looks.rs`.
 */
export interface Look {
  font?: string;
  /** Points. */
  size?: number;
  underline?: boolean;
  strike?: boolean;
  /** A name of the theme, or RRGGBB. */
  color?: string;
  /** Percent of a line, above or below it. */
  baseline?: number;
}
const known = new Map<string, Look>();
export const learnLooks = (looks: Readonly<Record<string, Look>>): void => {
  for (const [key, look] of Object.entries(looks)) known.set(key, look);
};
export const lookBehind = (key: string | undefined): Look => (key ? known.get(key) : undefined) ?? {};

/** How the script shows it. Size and font are of the slide: the script is read at one size. */
export function dressed(key: string): { class: string; style?: string; "data-look": string } {
  const { underline, strike, color, baseline = 0 } = lookBehind(key);
  const lines = [underline && "underline", strike && "line-through"].filter(Boolean).join(" ");
  const paint = color && (/^[\dA-F]{6}$/i.test(color) ? `#${color}` : `var(--deck-${color})`);
  const style = [lines && `text-decoration-line:${lines}`, paint && `--letter:${paint}`].filter(Boolean).join(";");
  return { class: `look${paint ? " look-color" : ""}${baseline > 0 ? " look-up" : baseline < 0 ? " look-down" : ""}`, "data-look": key, ...(style && { style }) };
}
