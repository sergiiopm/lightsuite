import { Mark } from "@tiptap/core";
import type { Mark as PmMark } from "@tiptap/pm/model";
import type { RunProps } from "@/model/document";
import { TOGGLE_KEYS, markToRunValue, type RunKey } from "../props";
import { charStyleClass } from "../styles/classes";
import { runCss } from "../styles/declarations";
import { rawRunCss } from "./raw";

const attr = (value: unknown) => ({ default: value, rendered: false as const });

const DEFAULTS: Partial<Record<RunKey, Record<string, unknown>>> = {
  underline: { style: "single", color: null },
  font: { name: "" },
};

const PARSE: Partial<Record<RunKey, string[]>> = {
  bold: ["strong", "b"],
  italic: ["em", "i"],
  underline: ["u"],
  strike: ["s", "del", "strike"],
};

function runMark(name: RunKey) {
  const toggle = (TOGGLE_KEYS as readonly string[]).includes(name);
  const defaults = toggle ? { on: true } : (DEFAULTS[name] ?? { value: null });
  return Mark.create({
    name,
    addAttributes: () => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, attr(value)])),
    parseHTML: () => (PARSE[name] ?? []).map((tag) => ({ tag })),
    renderHTML: ({ mark }) => {
      const value = markToRunValue(name, mark.attrs);
      if (name === "lang") return ["span", { lang: String(value) }, 0];
      if (name === "hidden") return ["span", { class: value ? "dl-hidden" : "dl-shown" }, 0];
      return ["span", { style: runCss({ [name]: value } as RunProps) }, 0];
    },
  });
}

export const CharStyle = Mark.create({
  name: "charStyle",
  addAttributes: () => ({ styleId: attr(null) }),
  renderHTML: ({ mark }) => ["span", { class: charStyleClass(String(mark.attrs.styleId)) }, 0],
});

export const Link = Mark.create({
  name: "link",
  inclusive: false,
  addAttributes: () => ({ href: attr(null), anchor: attr(null), tooltip: attr(null) }),
  parseHTML: () => [{ tag: "a[href]", getAttrs: (element) => ({ href: element.getAttribute("href") }) }],
  renderHTML: ({ mark }) => {
    const { href, anchor, tooltip } = mark.attrs as { href: string | null; anchor: string | null; tooltip: string | null };
    const target = (href ?? "") + (anchor ? `#${anchor}` : "");
    const safe = !/^\s*(javascript|data|vbscript):/i.test(target);
    return ["a", { class: "dl-link", rel: "noopener noreferrer", ...(safe && { href: target }), ...(tooltip && { title: tooltip }) }, 0];
  },
});

export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "",
  addAttributes: () => ({ id: attr(null) }),
  renderHTML: ({ mark }) => ["span", { class: "dl-comment", "data-comment": String(mark.attrs.id) }, 0],
});

const changeAttrs = { id: attr(null), author: attr(""), date: attr(null), raw: attr(null) };
const changeDom = (className: string, mark: PmMark) => ({
  class: className,
  "data-change": String(mark.attrs.id),
  "data-author": String(mark.attrs.author),
});

export const Insertion = Mark.create({
  name: "insertion",
  addAttributes: () => changeAttrs,
  renderHTML: ({ mark }) => ["ins", changeDom("dl-ins", mark), 0],
});
export const Deletion = Mark.create({
  name: "deletion",
  inclusive: false,
  addAttributes: () => changeAttrs,
  renderHTML: ({ mark }) => ["del", changeDom("dl-del", mark), 0],
});
export const FormatChange = Mark.create({
  name: "formatChange",
  inclusive: false,
  addAttributes: () => ({ ...changeAttrs, before: attr(null) }),
  renderHTML: ({ mark }) => ["span", changeDom("dl-fmt", mark), 0],
});

export const RawRPr = Mark.create({
  name: "rawRPr",
  addAttributes: () => ({ xml: attr("") }),
  renderHTML: ({ mark }) => {
    const style = rawRunCss(mark.attrs.xml);
    return ["span", style ? { style } : {}, 0];
  },
});

/** Order is nesting order: size sits outside what is drawn relative to it (highlight, underline, superscript). */
const RUN_MARK_ORDER: RunKey[] = [
  "font", "size", "color", "bold", "italic", "caps", "smallCaps", "letterSpacing", "lang", "vertAlign",
  "underline", "strike", "doubleStrike", "shading", "highlight", "hidden",
];

export const markExtensions = [
  Link, CommentMark, Insertion, Deletion, FormatChange, CharStyle, ...RUN_MARK_ORDER.map(runMark), RawRPr,
];
