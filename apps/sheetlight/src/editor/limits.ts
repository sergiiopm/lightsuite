import { getLanguage, translate } from "@/app/i18n";
import COUNTS from "@/editor/excel-counts.json";
import type { FormulaProblem } from "@/editor/language";
import type { Token } from "@/editor/tokenizer";
import { EngineError, type EngineOp } from "@/engine/contract";

/**
 * What Excel does not let anybody write, because then it does not open the file: functions with a wrong number of
 * arguments, and texts, formulas and cells that are too long. It is asked of what is written here, and never of a file.
 */

/** Of a text inside a formula. */
export const MAX_TEXT = 255;
export const MAX_FORMULA = 8192;
export const MAX_CELL = 32_767;

/** The least and the most arguments, the step between them when they go in pairs, and one number more that is right too. */
type Count = readonly number[];

/**
 * Asked to Excel (`qa.ps1 counts`). These are newer than the Excel that was asked, and come from its documentation.
 * Whatever is in neither place can have any arguments.
 */
const ARGUMENTS: Readonly<Record<string, Count>> = {
  ...COUNTS,
  BYCOL: [2, 2], BYROW: [2, 2], CHOOSECOLS: [2, 254], CHOOSEROWS: [2, 254], DROP: [2, 3], EXPAND: [2, 4], HSTACK: [1, 254],
  LAMBDA: [1, 254], MAKEARRAY: [3, 3], MAP: [2, 254], REDUCE: [3, 3], SCAN: [3, 3], TAKE: [2, 3], TEXTAFTER: [2, 6],
  TEXTBEFORE: [2, 6], TEXTSPLIT: [2, 6], TOCOL: [1, 3], TOROW: [1, 3], VSTACK: [1, 254], WRAPCOLS: [2, 3], WRAPROWS: [2, 3],
};

/** Null when any number of them is right. */
export const argumentsOf = (name: string): Count | null =>
  Object.prototype.hasOwnProperty.call(ARGUMENTS, name) ? ARGUMENTS[name] : null;

export const takes = ([least, most, step = 1, more]: Count, given: number): boolean =>
  given === more || (given >= least && given <= most && (given - least) % step === 0);

interface Call {
  readonly token: Token;
  commas: number;
  empty: boolean;
}

/** The functions of a formula with how many arguments each one has. */
function calls(tokens: ReadonlyArray<Token>): Call[] {
  const all: Call[] = [];
  // Null is a parenthesis or an array, whose commas are not between arguments.
  const open: (Call | null)[] = [];
  let before: Token | null = null;
  for (const token of tokens) {
    if (token.type === "whitespace") continue;
    const inside = open.at(-1);
    if (token.type === "close" || token.type === "arrayClose") open.pop();
    else {
      if (inside) {
        inside.empty = false;
        if (token.type === "comma") inside.commas += 1;
      }
      if (token.type === "open" || token.type === "arrayOpen") {
        const call = token.type === "open" && before?.type === "function" ? { token: before, commas: 0, empty: true } : null;
        if (call) all.push(call);
        open.push(call);
      }
    }
    before = token;
  }
  return all;
}

/** What Excel would not take of a formula whose syntax is right. `nameOf` gives the English name of a function, or null when it is not one of Excel. */
export function limitProblem(tokens: ReadonlyArray<Token>, nameOf: (written: string) => string | null): FormulaProblem | null {
  const at = (key: string, token: Token, params: Record<string, string | number>): FormulaProblem =>
    ({ message: translate(`msg.${key}`, params), start: token.start, end: token.end });
  for (const { token, commas, empty } of calls(tokens)) {
    const name = nameOf(token.text);
    const count = name === null ? null : argumentsOf(name);
    const given = empty ? 0 : commas + 1;
    if (!count || takes(count, given)) continue;
    const [least, most] = count;
    const key = most === 0 ? "noArguments" : given < least ? "fewArguments" : given > most ? "manyArguments" : "pairs";
    return at(key, token, { name: token.text.toUpperCase(), count: given < least ? least : most });
  }
  const long = tokens.find(({ type, text }) => type === "string" && text.slice(1, -1).replaceAll('""', '"').length > MAX_TEXT);
  return long ? at("longText", long, { count: MAX_TEXT }) : null;
}

/** The longest cell of a pasted text, cut as the engine does: by tabs and lines that are not inside the quotes of a cell. */
function longestOfText(text: string): number {
  let most = 0;
  let start = 0;
  let quoted = text[0] === '"';
  for (let i = 0; i <= text.length; i += 1) {
    const ch = text[i];
    if (quoted && i > start && ch === '"') {
      if (text[i + 1] === '"') i += 1;
      else quoted = false;
    } else if (i === text.length || (!quoted && (ch === "\t" || ch === "\n"))) {
      most = Math.max(most, i - start);
      start = i + 1;
      quoted = text[start] === '"';
    }
  }
  return most;
}

function longestOfHtml(html: string): number {
  // Without a long piece there is no long cell, and most tables end here.
  if (html.split(/<t[dh]\b/i).every((piece) => piece.length <= MAX_CELL)) return 0;
  const cells = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("td, th")].filter((cell) => !cell.querySelector("td, th"));
  return cells.reduce((most, cell) => Math.max(most, (cell.textContent ?? "").replace(/\s+/g, " ").trim().length), 0);
}

function longest(op: EngineOp): number {
  if (op.type === "setCells") return op.cells.reduce((most, { input }) => (input.startsWith("=") ? most : Math.max(most, input.length - (input.startsWith("'") ? 1 : 0))), 0);
  if (op.type !== "paste" || op.source.kind === "internal") return 0;
  return op.source.kind === "text" ? longestOfText(op.source.text) : longestOfHtml(op.source.html);
}

const written = (count: number): string => count.toLocaleString(getLanguage());

/** Refuses the changes that would leave a cell longer than those of Excel. All of them go through here. */
export function refuseLong(ops: ReadonlyArray<EngineOp>): void {
  const length = ops.reduce((most, op) => Math.max(most, longest(op)), 0);
  if (length > MAX_CELL) throw new EngineError("invalidOp", translate("msg.longCell", { count: written(MAX_CELL), length: written(length) }));
}
