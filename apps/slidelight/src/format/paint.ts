/** The fill and the line of shapes, for the bar, the keys and the palette. */
import type { Deck } from "~/app/deck";
import type { Coat, Painted } from "~/app/model";
import { registerCommands, type AppCommand } from "~/shell/commands";
import type { MessageKey } from "@/app/i18n";
import { act } from "./commands";
import "./locales";
import { paintedOf } from "./state";
import { wantStyles } from "./styles";

/** Null is several, or what is not one color. */
export interface Paint { fills: boolean; fill: string | null; line: string | null; width: number | null; dash: string | null }
const shared = <T>(values: readonly T[]): T | null => (values.length && values.every((value) => value === values[0]) ? values[0] : null);
export function summaryOf(shapes: readonly Painted[]): Paint | null {
  if (!shapes.length) return null;
  const full = shapes.filter(({ fills }) => fills);
  return {
    fills: full.length > 0, fill: shared(full.map(({ fill }) => fill)), line: shared(shapes.map(({ line }) => line)),
    width: shared(shapes.map(({ width }) => Math.round(width * 100) / 100)), dash: shared(shapes.map(({ dash }) => dash)),
  };
}
export function paintNow(deck: Deck): Paint | null {
  if (!deck.taken.length) return null;
  wantStyles(deck, [deck.current]);
  return summaryOf(paintedOf(deck));
}
export const paint = (deck: Deck, coat: Coat): void => act(deck, deck.canvas?.paint(coat));

const canPaint = ({ taken }: Deck) => taken.some(({ kind }) => ["sp", "cxnSp", "pic", "grpSp"].includes(kind));
const canFill = ({ taken }: Deck) => taken.some(({ kind }) => kind === "sp" || kind === "grpSp");
const one = (id: string, label: MessageKey, words: MessageKey, enabled: AppCommand["enabled"], coat: Coat): AppCommand => ({ id, label, words, enabled, run: (deck) => paint(deck, coat) });
registerCommands([
  one("shape.noFill", "look.noFill", "lookWords.fill", canFill, { fill: "none" }), one("shape.noLine", "look.noLine", "lookWords.line", canPaint, { line: "none" }),
  ...([["solid", "look.solid"], ["dash", "look.dash"], ["sysDot", "look.sysDot"]] as const).map(([dash, label]) => one(`shape.${dash}`, label, "lookWords.line", canPaint, { dash })),
]);
