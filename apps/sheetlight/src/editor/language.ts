import EXCEL from "@/editor/excel-names.json";
import { translate } from "@/app/i18n";
import { limitProblem, MAX_FORMULA } from "@/editor/limits";
import { ENGLISH_MARKS, tokenize, type FormulaMarks, type Token } from "@/editor/tokenizer";
import type { FunctionsLanguage, Locale } from "@/lib/locale";

/**
 * Formulas as the user reads and writes them. The engine and the files only know the ones in
 * English (`=IF(A1>1.5,"a","b")`); here they get the names of the language of the functions and the
 * marks of the region (`=SI(A1>1,5;"a";"b")`), and back.
 *
 * The names come from Excel (`excel-names.json`, made by `qa.ps1 names`).
 *
 * What is written in English is understood too. A formula is read in several ways, and the first one
 * that makes sense is taken: as the settings say, all in English, and then mixing both. So with
 * Spanish settings `=SUMA(1,2)` is 1.2, `=SUM(1,2)` is 3 and `=MAX(1,2)`, which is right in both
 * languages, is 1.2.
 */

type Names = Readonly<Record<string, string>>;
const upper = (names: Names): Names => Object.fromEntries(Object.entries(names).map(([key, value]) => [key.toUpperCase(), value]));
const swap = (names: Names): Names => Object.fromEntries(Object.entries(names).map(([key, value]) => [value.toUpperCase(), key]));

const TO_SPANISH: Names = EXCEL.functions;
const FROM_SPANISH = swap(TO_SPANISH);
const ERRORS_FROM_SPANISH = swap(EXCEL.errors);
const WORDS_FROM_SPANISH = swap(EXCEL.booleans);
const PARTS_TO_SPANISH = upper({ ...EXCEL.parts, "#This Row": "#Esta fila" });
const PARTS_FROM_SPANISH = swap({ ...EXCEL.parts, "#This Row": "#Esta fila" });

/** Names that this module takes for right besides those of Excel. */
export type Known = ReadonlySet<string>;
const NONE: Known = new Set();

const has = (names: Names, name: string): boolean => Object.prototype.hasOwnProperty.call(names, name);
const bare = (name: string): string => name.toUpperCase().replace(/^(_XLFN\.|_XLWS\.)+/, "");

/** `SUM` → `SUMA`. */
export function functionName(english: string, language: FunctionsLanguage): string {
  const name = bare(english);
  return language === "es" && has(TO_SPANISH, name) ? TO_SPANISH[name] : english;
}

/** What a cell shows for an error or a boolean: `#N/A` → `#N/D`, `TRUE` → `VERDADERO`. */
export function shownWord(word: string, language: FunctionsLanguage): string {
  const names: Names = has(EXCEL.errors, word) ? EXCEL.errors : EXCEL.booleans;
  return language === "es" && has(names, word) ? names[word] : word;
}

/** The error of the engine that somebody wrote, in either language. */
export function errorOf(written: string): string | null {
  const error = written.toUpperCase();
  return has(EXCEL.errors, error) ? error : has(ERRORS_FROM_SPANISH, error) ? ERRORS_FROM_SPANISH[error] : null;
}

/** The English name of a function written in either language. In the one of the settings first: `DECIMAL` is one thing in each. */
export function englishName(written: string, language: FunctionsLanguage): string | null {
  const name = bare(written);
  const inSpanish = has(FROM_SPANISH, name) ? FROM_SPANISH[name] : null;
  const inEnglish = has(TO_SPANISH, name) ? name : null;
  return language === "es" ? inSpanish ?? inEnglish : inEnglish ?? inSpanish;
}

const marksOf = (locale: Locale): FormulaMarks => locale;

/** The separators and the parts of a table reference: `Ventas[[#Headers],[Importe]]`. */
function translateBrackets(text: string, from: string, to: string, parts: Names): string {
  let depth = 0;
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'") {
      out += text.slice(i, i + 2);
      i += 1;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") depth -= 1;
    if (ch === "#" && text[i - 1] === "[") {
      const end = text.indexOf("]", i);
      const part = end < 0 ? "" : text.slice(i, end).toUpperCase();
      if (has(parts, part)) {
        out += parts[part];
        i = end - 1;
        continue;
      }
    }
    out += depth === 1 && ch === from && text[i - 1] === "]" ? to : ch;
  }
  return out;
}

/** The error alone: it may be of a sheet (`Hoja1!#REF!`). */
const changeError = (text: string, change: (error: string) => string): string => {
  const at = text.lastIndexOf("#");
  return text.slice(0, at) + change(text.slice(at).toUpperCase());
};

/** A formula of the engine, as this user reads it. */
export function showFormula(formula: string, locale: Locale): string {
  if (!formula.startsWith("=")) return formula;
  const spanish = locale.functions === "es";
  const out: string[] = [];
  let braces = 0;
  const tokens = tokenize(formula);
  for (let i = 0; i < tokens.length; i += 1) {
    const { type, text } = tokens[i];
    // The engine keeps `TRUE` as the function of the same name.
    if (type === "function" && has(EXCEL.booleans, text.toUpperCase()) && tokens[i + 1]?.type === "open" && tokens[i + 2]?.type === "close") {
      out.push(shownWord(text.toUpperCase(), locale.functions));
      i += 2;
      continue;
    }
    if (type === "arrayOpen") braces += 1;
    else if (type === "arrayClose") braces -= 1;
    if (type === "comma") out.push(braces > 0 ? locale.arrayCol : locale.list);
    else if (type === "number") out.push(text.replace(".", locale.decimal));
    else if (type === "function") out.push(functionName(text, locale.functions));
    else if (type === "bool") out.push(shownWord(text.toUpperCase(), locale.functions));
    else if (type === "error") out.push(changeError(text, (error) => shownWord(error, locale.functions)));
    else if (type === "name" && text.includes("[")) out.push(translateBrackets(text, ",", locale.list, spanish ? PARTS_TO_SPANISH : {}));
    else out.push(text);
  }
  return out.join("");
}

/** A formula as the engine wants it, or what is wrong with it. */
export type Reading = { readonly formula: string } | FormulaProblem;

export interface FormulaProblem {
  /** What is wrong and, after an empty line, what to do. */
  readonly message: string;
  /** The part that is wrong. */
  readonly start: number;
  readonly end: number;
  /** What was probably meant by that part. */
  readonly instead?: string;
}

interface Way {
  readonly marks: FormulaMarks;
  /** Null takes the names of both languages. */
  readonly names: FunctionsLanguage | null;
}

/**
 * Reads what was written. `known` has the names of functions that are not of Excel and may be used,
 * such as those that the cell already had.
 */
export function readFormula(text: string, locale: Locale, known: Known = NONE): Reading {
  if (!text.startsWith("=")) return { formula: text };
  const marks = marksOf(locale);
  const comma: FormulaMarks = { decimal: ",", list: ";", arrayCol: "\\" };
  const ways: Way[] = [
    { marks, names: locale.functions }, { marks: ENGLISH_MARKS, names: "en" }, { marks, names: null },
    { marks: ENGLISH_MARKS, names: null }, { marks: comma, names: null },
  ];
  for (const { marks, names } of ways) {
    const tokens = tokenize(text, marks);
    if (syntaxProblem(tokens, marks) || unknownFunction(tokens, names, known)) continue;
    const language = names ?? locale.functions;
    const own = ownNames(tokens);
    const beyond = limitProblem(tokens, (name) => (own.has(bare(name)) ? null : englishName(name, language)));
    if (beyond) return beyond;
    const formula = translateTokens(tokens, marks, language);
    return formula.length > MAX_FORMULA ? { message: translate("msg.longFormula", { count: MAX_FORMULA }), start: 0, end: text.length } : { formula };
  }
  const tokens = tokenize(text, marks);
  // A name that does not exist says more than the separators that come with it.
  return nameProblem(tokens, locale, known) ?? syntaxProblem(tokens, marks) ?? general(0, text.length);
}

function translateTokens(tokens: ReadonlyArray<Token>, marks: FormulaMarks, language: FunctionsLanguage): string {
  return tokens.map(({ type, text }) => {
    switch (type) {
      case "comma": return ",";
      case "number": return text.replace(marks.decimal, ".");
      case "function": return englishName(text, language) ?? text;
      case "bool": return WORDS_FROM_SPANISH[text.toUpperCase()] ?? text;
      case "error": return changeError(text, (error) => ERRORS_FROM_SPANISH[error] ?? error);
      case "name": return text.includes("[") ? translateBrackets(text, marks.list, ",", PARTS_FROM_SPANISH) : text;
      default: return text;
    }
  }).join("");
}

/** The names that a formula gives to its own functions, with `LET` or `LAMBDA`. */
const ownNames = (tokens: ReadonlyArray<Token>): Set<string> =>
  new Set(tokens.filter(({ type }) => type === "name").map(({ text }) => text.toUpperCase()));

/** Functions of other programs, that Excel writes with a prefix. */
const isForeign = (name: string): boolean => /^_XL|!/.test(name);

function unknownFunction(tokens: ReadonlyArray<Token>, language: FunctionsLanguage | null, known: Known): Token | null {
  const own = ownNames(tokens);
  return tokens.find(({ type, text }) => {
    if (type !== "function") return false;
    const name = bare(text);
    if (known.has(name) || own.has(name) || isForeign(text.toUpperCase())) return false;
    if (language === null) return !has(FROM_SPANISH, name) && !has(TO_SPANISH, name);
    return !has(language === "es" ? FROM_SPANISH : TO_SPANISH, name);
  }) ?? null;
}

/** Functions of a formula that are not of Excel, for `known`. */
export function otherFunctions(formula: string): Known {
  return new Set(tokenize(formula).filter(({ type, text }) => type === "function" && !has(TO_SPANISH, bare(text))).map(({ text }) => bare(text)));
}

const message = (key: string, params: Record<string, string>, hint = ""): string => {
  const first = translate(`msg.${key}`, params);
  return hint ? `${first}\n\n${hint}` : first;
};
const general = (start: number, end: number): FormulaProblem => ({ message: message("badFormula", {}, translate("msg.badFormulaHint")), start, end });

function nameProblem(tokens: ReadonlyArray<Token>, locale: Locale, known: Known): FormulaProblem | null {
  const token = unknownFunction(tokens, null, known);
  if (!token) return null;
  const instead = likelyFunction(token.text, locale.functions);
  return {
    message: message("noFunction", { name: token.text }, instead ? translate("msg.didYouMean", { name: instead }) : ""),
    start: token.start, end: token.end, ...(instead && { instead }),
  };
}

const plain = (name: string): string => name.normalize("NFD").replace(/[\u0300-\u036f.]/g, "").toUpperCase();

/** The function whose name is nearest to what was written, in the language of the settings, or null when none is near. */
export function likelyFunction(written: string, language: FunctionsLanguage): string | null {
  const wanted = plain(bare(written));
  let best: string | null = null;
  // One mistake in short names, up to three in long ones.
  let limit = Math.min(3, Math.floor(wanted.length / 3)) + 1;
  for (const [english, spanish] of Object.entries(TO_SPANISH)) {
    // Both languages are looked at, and the one of the settings goes first.
    for (const name of language === "es" ? [spanish, english] : [english, spanish]) {
      const far = distance(wanted, plain(name), limit);
      if (far < limit) {
        limit = far;
        best = english;
      }
    }
  }
  return best && functionName(best, language);
}

/** Letters to change, add, take away or swap to go from one to the other, or `limit` when they are that many. */
function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) >= limit) return limit;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    before = row;
    row = next;
  }
  return Math.min(limit, row[b.length]);
}

const OPERANDS = new Set(["number", "string", "bool", "error", "ref", "name"]);
const UNARY = new Set(["+", "-", "@"]);

/** `A1:B2`, or a part of a table. */
const isPlace = ({ type, text }: Token) => type === "ref" || (type === "name" && text.endsWith("]"));

/** `[Libro.xlsx]Hoja1!`, also with its folder. */
const OTHER_BOOK = /'[^']*\[[^\]]+\][^']*'!|\[[^[\]]+\][^\s'!()[\]*/+\-&=<>,;^:]*!/u;
/** `Ene:Dic!`. What comes after another `!` is the end of a range. */
const SEVERAL_SHEETS = /'[^':]+:[^':]+'!|(?<![!$.\p{L}\p{N}_])(?!\p{L}{1,3}\d+:)[\p{L}_][\p{L}\p{N}_.]*:[\p{L}_][\p{L}\p{N}_.]*!/u;

/** A reference that Excel has and is not calculated here. It is not a mistake of who writes, and it is said as what it is. */
export function notHere(formula: string): FormulaProblem | null {
  const text = formula.replace(/"[^"]*"/g, (quoted) => " ".repeat(quoted.length));
  for (const [what, key] of [[OTHER_BOOK, "otherBooks"], [SEVERAL_SHEETS, "severalSheets"]] as const) {
    const found = what.exec(text);
    if (found) return { message: translate(`missing.${key}`), start: found.index, end: found.index + found[0].length };
  }
  return null;
}

/**
 * Cheap check before sending a formula to the engine, which has its own and the last word.
 * Null when nothing obvious is wrong.
 */
export function syntaxProblem(all: ReadonlyArray<Token>, marks: FormulaMarks): FormulaProblem | null {
  const tokens = all.filter(({ type }) => type !== "whitespace");
  const at = (key: string, token: Token, hint = ""): FormulaProblem =>
    ({ message: message(key, { part: token.text, list: marks.list }, hint), start: token.start, end: token.end });
  if (tokens.length <= 1) return general(0, tokens[0]?.end ?? 0);
  const open: Token[] = [];
  for (let k = 1; k < tokens.length; k += 1) {
    const token = tokens[k];
    const before = tokens[k - 1];
    const afterOperator = before.type === "operator" && before.text !== "%";
    if (token.type === "unknown" || (token.type === "string" && token.unterminated)) return at("badPart", token);
    if (token.foreign) return at("badSeparator", token);
    if (token.type === "open" || token.type === "arrayOpen") {
      open.push(token);
    } else if (token.type === "close" || token.type === "arrayClose") {
      const opened = open.pop();
      if (!opened || (opened.type === "open") !== (token.type === "close")) return at("extraClose", token);
      if (afterOperator) return at("missingAfter", before);
    } else if (token.type === "comma" || token.type === "semicolon") {
      if (open.length === 0) return at("separatorOutside", token);
      if (afterOperator) return at("missingAfter", before);
    } else if (token.type === "operator" && !UNARY.has(token.text)) {
      if (afterOperator) return at("missingAfter", before);
      if (["eq", "open", "comma"].includes(before.type)) return at("missingBefore", token);
    }
    const starts = OPERANDS.has(token.type) || token.type === "function" || token.type === "arrayOpen";
    const ended = OPERANDS.has(before.type) || before.type === "close" || before.type === "arrayClose" || before.text === "%";
    // A space between two references is the operator of what they share.
    if (starts && ended && !(isPlace(token) && isPlace(before))) return at("missingOperator", token, translate("msg.missingOperatorHint", { list: marks.list }));
  }
  const last = tokens[tokens.length - 1];
  if (last.type === "operator" && last.text !== "%") return at("missingAfter", last);
  if (last.type === "function") return general(last.start, last.end);
  if (open.length > 0) return at("missingClose", open[open.length - 1]);
  return null;
}
