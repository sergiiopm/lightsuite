/**
 * Corrections while typing, as Word makes them. What was typed goes in first and the correction is an
 * undo step of its own, so one Ctrl+Z gives back exactly what was typed.
 */
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { getParts } from "../parts";
import { charStyleOf, marksToRunProps } from "../props";
import { currentParagraph, resolverOf } from "../commands/util";

export interface AutoCorrect {
  /** Curly quotes, or those of the language of the text, and apostrophes. */
  quotes: boolean;
  /** "a--b" to a long dash, and "a - b" or "a -- b" to a short one. */
  dashes: boolean;
  /** Three full stops to one character. */
  ellipsis: boolean;
  /** (c), (r) and (tm). */
  symbols: boolean;
  /** Capital letter at the start of a paragraph and of a sentence. */
  capitals: boolean;
}
export const AUTO_CORRECT: Readonly<AutoCorrect> = { quotes: true, dashes: true, ellipsis: true, symbols: true, capitals: false };

/** Meta of the transactions that start or end a correction, for the text of shapes, whose history is that of the document. */
export const CORRECTION = "autoCorrect";

type Quotes = readonly [open: string, close: string, singleOpen: string, singleClose: string];
const CURLY: Quotes = ["“", "”", "‘", "’"];
const LOW: Quotes = ["„", "“", "‚", "‘"];
const ANGLE: Quotes = ["\u00ab", "\u00bb", "‘", "’"];
const NORDIC: Quotes = ["”", "”", "’", "’"];
/** Measured in Word, by language. The rest are as in English. */
const QUOTES: Record<string, Quotes> = {
  fr: ["\u00ab\u00a0", "\u00a0\u00bb", "‘", "’"],
  de: LOW, cs: LOW, sk: LOW, bg: LOW, "de-ch": ANGLE, "de-li": ANGLE,
  nb: ANGLE, nn: ANGLE, no: ANGLE, el: ANGLE, uk: ANGLE,
  sv: NORDIC, da: NORDIC, fi: NORDIC,
  pl: ["„", "”", "‘", "’"], ro: ["„", "”", "‚", "’"], hu: ["„", "”", "’", "’"],
  ru: ["\u00ab", "\u00bb", "'", "'"], hr: ["„", "“", "'", "'"], sl: ["\u00bb", "\u00ab", "'", "'"],
};
const quotesOf = (language: string): Quotes => QUOTES[language.toLowerCase()] ?? QUOTES[language.toLowerCase().split("-")[0]] ?? CURLY;

/** Stands for deleted text, which is still there while changes are tracked. */
const GONE = "\u0000";
const OBJECT = "\ufffc";
const SYMBOLS: Record<string, string> = { "(c)": "©", "(r)": "®", "(tm)": "™" };
/** After one of these a full stop does not end the sentence. Single letters neither. */
const ABBREVIATIONS = new Set(("etc sr sra srta sres dr dra dña ud uds núm nº n.º art arts pág págs p.ej ej vol cap fig tel aprox avda máx mín mr mrs ms prof st vs no " +
  "approx dept inc ltd co jr fig figs e.g i.e cf al nr bzw z.b d.h usw").split(" "));

/** The text before the cursor, one character for each position. */
function textBefore(state: EditorState): string {
  const { $from } = state.selection;
  let text = "";
  $from.parent.forEach((node: PmNode, offset) => {
    if (offset >= $from.parentOffset) return;
    const isGone = node.marks.some((mark) => mark.type.name === "deletion");
    const own = node.isText ? (isGone ? GONE.repeat(node.nodeSize) : node.text!)
      : (/^(?:tab|hardBreak|pageBreak|columnBreak)$/.test(node.type.name) ? "\n" : OBJECT).repeat(node.nodeSize);
    text += own.slice(0, $from.parentOffset - offset);
  });
  return text;
}

interface Correction { at: number; length: number; text: string }

/** `text` ends with what was just typed. With `isEnd` it ends in a space nobody typed, because of Enter. */
export function correctionFor(text: string, settings: AutoCorrect, language: string): Correction | null {
  const last = text.at(-1)!;
  const end = text.length;
  if (settings.quotes && (last === '"' || last === "'")) {
    const before = text.slice(0, -1).replaceAll(GONE, "").at(-1);
    const isOpening = before === undefined || /[\s([{<\-–—¿¡/=“„‘‚\u00ab]/u.test(before);
    const [open, close, singleOpen, singleClose] = quotesOf(language);
    // In "‚a‘" the last one closes, unlike that of "geht’s".
    const isOpen = text.lastIndexOf(singleOpen) > text.lastIndexOf(singleClose);
    const isApostrophe = last === "'" && !isOpen && before !== undefined && /[\p{L}\p{N}]/u.test(before);
    const quote = last === '"' ? (isOpening ? open : close) : isOpening ? singleOpen : isApostrophe && singleClose !== "'" ? "’" : singleClose;
    return quote === last ? null : { at: end - 1, length: 1, text: quote };
  }
  if (settings.ellipsis && last === ".") return /(?<!\.)\.\.\.$/.test(text) ? { at: end - 3, length: 3, text: "…" } : null;
  if (settings.symbols && last === ")") {
    const typed = /\((?:c|r|tm)\)$/i.exec(text)?.[0];
    return typed ? { at: end - typed.length, length: typed.length, text: SYMBOLS[typed.toLowerCase()] } : null;
  }
  if (last !== " " || !settings.dashes) return null;
  const short = /[^\s\-\u0000] (--?) [^\s\-\u0000][^\s\u0000]* $/.exec(text);
  if (short) return { at: short.index + 2, length: short[1].length, text: "–" };
  // Not in addresses nor paths.
  const long = /(?:^|\s)([^\s\-\u0000][^\s\u0000]*?)--[^\s\-\u0000][^\s\u0000]* $/.exec(text);
  return long && !/[/\\@]|www\./.test(long[0]) ? { at: long.index + long[0].indexOf("--"), length: 2, text: "—" } : null;
}

/** The capital of the word that has just ended with a space or Enter. */
export function capitalFor(text: string): Correction | null {
  const word = /(?:^|\s)([¿¡("“„‘\u00ab]*\u00a0?)(\p{Ll}[\p{Ll}'’-]*)[,;:.!?)"”…]* $/u.exec(text);
  if (!word || text.includes(GONE)) return null;
  const at = word.index + word[0].indexOf(word[2], word[1].length);
  const before = text.slice(0, word.index).trimEnd();
  const isStart = before === "" ? word.index === 0 || text.slice(0, at).trim() === word[1].trim() : /[.!?]["”’\u00bb)]*$/.test(before);
  const token = /([\p{L}\p{N}.º]+)\.$/u.exec(before)?.[1].toLowerCase();
  if (!isStart || text.slice(0, at).includes("\n") || (token && (/^\p{L}$/u.test(token.split(".").at(-1)!) || ABBREVIATIONS.has(token)))) return null;
  return { at, length: 1, text: text[at].toUpperCase() };
}

const isCode = (state: EditorState) => {
  const resolver = resolverOf(state);
  const paragraph = currentParagraph(state);
  const names = [paragraph?.node.attrs.styleId, charStyleOf(state.selection.$from.marks())].map((id) => resolver.sheet.styles[id ?? ""]?.name ?? "");
  return names.some((name) => /\bcode\b|\bhtml (?:preformatted|keyboard|sample|typewriter)/i.test(name));
};

function languageAt(state: EditorState): string {
  const paragraph = currentParagraph(state);
  const marks = state.storedMarks ?? state.selection.$from.marks();
  return marksToRunProps(marks).lang ?? resolverOf(state).resolveMarks(paragraph?.node.attrs ?? {}, marks).lang ?? getParts(state).settings.language ?? "";
}

/** Corrects what is before the cursor. `ending` is a space for Enter, which ends a word without writing it. */
function correct(view: EditorView, settings: AutoCorrect, ending = ""): void {
  const { state } = view;
  if (!(state.selection instanceof TextSelection) || !state.selection.empty || !state.selection.$from.parent.isTextblock) return;
  const typed = textBefore(state) + ending;
  if (!typed) return;
  const found = [correctionFor(typed, settings, languageAt(state)), settings.capitals && typed.endsWith(" ") ? capitalFor(typed) : null]
    .filter((item): item is Correction => Boolean(item));
  if (!found.length || isCode(state)) return;
  const start = state.selection.$from.start();
  // From the end, so the places before stay as they were.
  for (const { at, length, text } of found.sort((a, b) => b.at - a.at)) {
    const { storedMarks, tr } = view.state;
    tr.insertText(text, start + at, start + at + length);
    view.dispatch(closeHistory(tr).setStoredMarks(storedMarks).setMeta(CORRECTION, true));
  }
  view.dispatch(closeHistory(view.state.tr).setStoredMarks(view.state.storedMarks).setMeta(CORRECTION, true));
}

export type AutoCorrectOption = Partial<AutoCorrect> | false | (() => Partial<AutoCorrect> | false);

export function autoCorrectPlugin(option: AutoCorrectOption = {}): Plugin {
  const read = (): AutoCorrect | null => {
    const own = typeof option === "function" ? option() : option;
    return own ? { ...AUTO_CORRECT, ...own } : null;
  };
  return new Plugin({
    props: {
      handleTextInput(view, _from, _to, text, insert) {
        if (!/^["'.) ]$/.test(text) || view.composing) return false;
        const settings = read();
        if (!settings) return false;
        const before = view.state;
        view.dispatch(insert());
        if (view.state !== before) correct(view, settings);
        return true;
      },
      handleKeyDown(view, event) {
        if (event.key === "Enter" && !event.ctrlKey && !event.altKey && !event.metaKey && !view.composing) {
          const settings = read();
          if (settings) correct(view, settings, " ");
        }
        return false;
      },
    },
  });
}
