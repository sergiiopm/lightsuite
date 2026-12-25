/** What Word puts in the clipboard outside plain HTML: equations in comments, symbols, list labels and pictures in RTF. */
import type { NumberingLevel } from "@/model/document";
import { createListLevels } from "../styles/defaults";

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const decode = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  const code = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : 0;
  return name ? ENTITIES[name] ?? whole : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
});

const MATH_FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';

/**
 * Office Math as Word writes it inside HTML: the text goes straight in `m:r`, with HTML
 * tags for its look around it. Returns the equations, or none when it is not well formed.
 */
export function ommlFromHtml(html: string): string[] {
  const open: string[] = [];
  const found: string[] = [];
  let out = "";
  let skipped = 0;
  for (const token of html.match(/<[^>]*>|[^<]+/g) ?? []) {
    const tag = /^<(\/?)m:(\w+)([^>]*?)(\/?)>$/.exec(token);
    if (!token.startsWith("<")) {
      if (open.at(-1) !== "r" || skipped) continue;
      const text = decode(token.replace(/[ \t\r\n]+/g, " "));
      out += `${MATH_FONT}<m:t xml:space="preserve">${escapeXml(text)}</m:t>`;
      continue;
    }
    if (!tag) continue;
    const [, closing, name, attributes, empty] = tag;
    if (name === "ctrlPr") {
      if (!empty) skipped += closing ? -1 : 1;
      continue;
    }
    if (skipped) continue;
    if (closing) {
      if (open.pop() !== name) return [];
      out += `</m:${name}>`;
    } else {
      const value = /\sm:val=(?:"([^"]*)"|'([^']*)'|(\S+))/.exec(attributes);
      const text = value && decode(value[1] ?? value[2] ?? value[3]);
      out += `<m:${name}${text === null ? "" : ` m:val="${escapeXml(text === "on" ? "1" : text === "off" ? "0" : text)}"`}${empty ? "/" : ""}>`;
      if (!empty) open.push(name);
    }
    if (!open.length) {
      if (/^<m:oMath(?:Para)?>/.test(out)) found.push(out);
      out = "";
    }
  }
  return open.length ? [] : found;
}

/** Leaves out the picture of an equation that Word adds for other programs. The conditions nest. */
function dropFallbacks(html: string): string {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (const match of html.matchAll(/<!\[(if|endif)([^\]]*)\]>/gi)) {
    if (!depth) parts.push(html.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[1].toLowerCase() === "if") {
      if (depth || /!\s*msEquation/i.test(match[2])) depth += 1;
    } else if (depth) depth -= 1;
  }
  parts.push(html.slice(last));
  return parts.join("");
}

/** Word's own marks as elements the importer knows, and the rest of its conditions away. */
export function prepareWordHtml(html: string): string {
  const prepared = html
    .replace(/<!--\[if gte msEquation[^\]]*\]>([\s\S]*?)<!\[endif\]-->/gi, (_, math: string) =>
      ommlFromHtml(math).map((omml) => `<dl-math data-omml="${escapeXml(omml)}"></dl-math>`).join(""))
    .replace(/<!--(?!\s*(?:Start|End)Fragment)[\s\S]*?-->/g, "")
    // A deleted paragraph mark: its (empty) text is inside the deletion.
    .replace(/<o:p>\s*(?:&nbsp;)?\s*<\/o:p>(\s*<\/del>)/gi, "<dl-join></dl-join>$1");
  return dropFallbacks(prepared).replace(/<\/?o:p>/gi, "");
}

const SYMBOL_FONT = /^(?:symbol|wingdings|webdings)/i;
/** Fonts of symbols have their characters at F000 and up. */
export const symbolText = (text: string, font: string) =>
  (SYMBOL_FONT.test(font) ? text.replace(/[\u0021-\u00ff]/g, (char) => String.fromCharCode(0xf000 + char.charCodeAt(0))) : text);

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
function romanValue(text: string): number | null {
  const digits = [...text.toLowerCase()].map((char) => ROMAN[char]);
  if (!/^(?=.)m*(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i.test(text)) return null;
  return digits.reduce((sum, digit, index) => sum + (digit < (digits[index + 1] ?? 0) ? -digit : digit), 0);
}
/** Of the two readings of a letter, the one that comes first in its series: "i" is 1 and "c" is 3. */
function readNumber(text: string): { format: string; value: number } | null {
  if (/^\d+$/.test(text)) return { format: "decimal", value: Number(text) };
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null;
  const prefix = text === text.toLowerCase() ? "lower" : "upper";
  const roman = romanValue(text);
  const letter = /^([a-z])\1*$/i.test(text) ? text.toLowerCase().charCodeAt(0) - 96 + 26 * (text.length - 1) : null;
  if (roman !== null && (letter === null || roman < letter)) return { format: `${prefix}Roman`, value: roman };
  return letter === null ? null : { format: `${prefix}Letter`, value: letter };
}

/**
 * The definition of a list level from the first label Word wrote as text: "1.", "a)", "2.1.", "·".
 * `known` are the levels already seen; the ones above it take their first number from this label.
 */
export function levelsFromLabel(label: string, font: string, levels: NumberingLevel[], index: number, known: ReadonlySet<number>): NumberingLevel[] {
  const next = [...levels];
  const pieces = [...label.matchAll(/\d+|(?<![a-z])[a-z]+(?![a-z])/gi)];
  // Words before the number, as in "Article 1.2", are part of the text.
  const first = pieces.findIndex((piece) => readNumber(piece[0]) && (/^\d/.test(piece[0]) || !/\d/.test(label) || pieces.indexOf(piece) > 0));
  const numbers = first < 0 ? [] : pieces.slice(first).slice(-index - 1);
  const read = numbers.map((piece) => readNumber(piece[0]));
  const isBullet = !numbers.length || read.includes(null) || (label === "o" && /courier/i.test(font));
  if (isBullet) {
    const bullet = createListLevels("bullet")[index];
    const text = symbolText(label, font);
    next[index] = { ...bullet, text: text || bullet.text, run: { font: text && font ? font : bullet.run!.font! } };
    return next;
  }
  let text = "";
  let at = 0;
  numbers.forEach((piece, order) => {
    const level = index - numbers.length + 1 + order;
    text += `${label.slice(at, piece.index).replace(/%/g, "")}%${level + 1}`;
    at = piece.index + piece[0].length;
    if (level < index && !known.has(level)) next[level] = { ...next[level], start: read[order]!.value };
  });
  text += label.slice(at).replace(/%/g, "");
  const own = read.at(-1)!;
  next[index] = { ...next[index], format: own.format, text, start: own.value };
  return next;
}

export interface RtfPicture {
  mime: string;
  hex: string;
  /** Size on the page, in twips. */
  width: number;
  height: number;
}

/** PNG and JPEG pictures of an RTF, in order. The copies for old programs are left out. */
export function rtfPictures(rtf: string): RtfPicture[] {
  const pictures: RtfPicture[] = [];
  for (let at = rtf.indexOf("\\pict"); at >= 0; at = rtf.indexOf("\\pict", at + 5)) {
    if (/[a-z]/i.test(rtf[at + 5] ?? "") || /\{\\nonshppict\s*\{?\s*$/.test(rtf.slice(Math.max(0, at - 40), at))) continue;
    // The data is a run of hexadecimal digits after the properties, some of them in groups.
    let depth = 1;
    let end = at;
    while (depth > 0 && end < rtf.length) {
      end += 1;
      if (rtf[end] === "\\") end += 1;
      else if (rtf[end] === "{") depth += 1;
      else if (rtf[end] === "}") depth -= 1;
    }
    let body = rtf.slice(at, end);
    while (/\{[^{}]*\}/.test(body)) body = body.replace(/\{[^{}]*\}/g, " ");
    const kind = /\\(png|jpeg)blip/.exec(body)?.[1];
    const hex = kind ? /(?:^|[\s}])([0-9a-f\s]{16,})$/i.exec(body)?.[1].replace(/\s+/g, "") : undefined;
    if (hex && hex.length % 2 === 0) {
      const number = (name: string, fallback: number) => Number(new RegExp(`\\\\${name}(-?\\d+)`).exec(body)?.[1] ?? fallback);
      pictures.push({
        mime: `image/${kind}`, hex,
        width: (number("picwgoal", 0) * number("picscalex", 100)) / 100, height: (number("pichgoal", 0) * number("picscaley", 100)) / 100,
      });
    }
    at = end;
  }
  return pictures;
}

function dataUrl({ mime, hex }: RtfPicture): string {
  let binary = "";
  for (let at = 0; at < hex.length; at += 2) binary += String.fromCharCode(parseInt(hex.slice(at, at + 2), 16));
  return `data:${mime};base64,${btoa(binary)}`;
}

const FILE_IMAGE = /<img\b[^>]*?\ssrc\s*=\s*(["'])file:[^"']*\1[^>]*>/gi;

/**
 * Word's HTML points to pictures in its temporary folder, which a page cannot read. The RTF of the same
 * copy has them inside, in the same order. When some are missing there, the size tells which.
 */
export function withRtfPictures(html: string, readRtf: () => string): string {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  const count = clean.match(FILE_IMAGE)?.length ?? 0;
  if (!count) return html;
  const pictures = rtfPictures(readRtf());
  if (!pictures.length) return html;
  const isSame = (tag: string, picture: RtfPicture) => ["width", "height"].every((name) => {
    const size = Number(new RegExp(`\\s${name}\\s*=\\s*["']?(\\d+)`).exec(tag)?.[1] ?? 0) * 15;
    return !size || Math.abs(size - picture[name as "width" | "height"]) <= Math.max(45, size * 0.03);
  });
  let next = 0;
  return clean.replace(FILE_IMAGE, (tag) => {
    const index = pictures.length === count ? next : pictures.findIndex((picture, position) => position >= next && isSame(tag, picture));
    if (index < 0) return tag;
    next = index + 1;
    return tag.replace(/(\ssrc\s*=\s*)(["'])file:[^"']*\2/i, (_, before: string) => `${before}"${dataUrl(pictures[index])}"`);
  });
}
