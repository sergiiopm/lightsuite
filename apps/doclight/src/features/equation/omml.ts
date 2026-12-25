/** The equation tree to Office Math and back. */
import { ALPHABETS, FROM_ALPHABET, alphabetWith, toAlphabet } from "./symbols";
import type { MathItem, Row, RunStyle } from "./tree";

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = '<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr>';
const CONTROL = `<m:ctrlPr>${FONT}</m:ctrlPr>`;
const val = (name: string, value: string) => `<m:${name} m:val="${escape(value)}"/>`;
const props = (name: string, content = "") => `<m:${name}Pr>${content}${CONTROL}</m:${name}Pr>`;
const arg = (name: string, row: Row | undefined) => `<m:${name}>${(row ?? []).map(write).join("")}</m:${name}>`;

const mathRun = (text: string, format = "") =>
  `<m:r>${format && `<m:rPr>${format}</m:rPr>`}${FONT}<m:t xml:space="preserve">${escape(text)}</m:t></m:r>`;

/**
 * Letters of other alphabets are written as Word does, plain and with the alphabet as a property.
 * When it saves, Word turns the characters into that, and forgets the bold ones.
 */
function writeRun(text: string, bold: boolean): string {
  let [result, pending, alphabet] = ["", "", ""];
  const flush = () => {
    if (!pending) return;
    const { scr, sty } = ALPHABETS[alphabet] ?? {};
    result += mathRun(pending, sty ? (scr === "roman" ? "" : val("scr", scr)) + val("sty", sty) : "");
    pending = "";
  };
  for (const char of text) {
    const [name, plain] = FROM_ALPHABET.get(char) ?? [bold ? "boldsymbol" : "", char];
    if (name !== alphabet) flush();
    alphabet = name;
    pending += plain;
  }
  flush();
  return result;
}

const SUM_LIKE = /[∑∏∐⋃⋂⋁⋀]/u;

function write(node: MathItem): string {
  switch (node.t) {
    case "run":
      if (node.style === "text") return mathRun(node.text, "<m:nor/>");
      return node.style === "roman" ? mathRun(node.text, val("sty", "p")) : writeRun(node.text, node.style === "bold");
    case "frac": return `<m:f>${props("f", node.kind ? val("type", node.kind) : "")}${arg("num", node.num)}${arg("den", node.den)}</m:f>`;
    case "script": {
      const name = node.sub && node.sup ? "sSubSup" : node.sub ? "sSub" : "sSup";
      return `<m:${name}>${props(name)}${arg("e", node.base)}${node.sub ? arg("sub", node.sub) : ""}${node.sup ? arg("sup", node.sup) : ""}</m:${name}>`;
    }
    case "rad": return `<m:rad>${props("rad", node.deg?.length ? "" : val("degHide", "1"))}${arg("deg", node.deg)}${arg("e", node.e)}</m:rad>`;
    case "nary": {
      const under = node.limits ?? SUM_LIKE.test(node.chr);
      const inner = val("chr", node.chr) + val("limLoc", under ? "undOvr" : "subSup") +
        (node.sub ? "" : val("subHide", "1")) + (node.sup ? "" : val("supHide", "1"));
      return `<m:nary>${props("nary", inner)}${arg("sub", node.sub)}${arg("sup", node.sup)}${arg("e", node.e)}</m:nary>`;
    }
    case "delim":
      return `<m:d>${props("d", val("begChr", node.open) + (node.separator ? val("sepChr", node.separator) : "") + val("endChr", node.close))}${node.parts.map((part) => arg("e", part)).join("")}</m:d>`;
    case "matrix": {
      const columns = Math.max(1, ...node.rows.map((row) => row.length));
      const shape = `<m:mcs><m:mc><m:mcPr>${val("count", String(columns))}${val("mcJc", "center")}</m:mcPr></m:mc></m:mcs>`;
      return `<m:m>${props("m", shape)}${node.rows.map((row) => `<m:mr>${row.map((cell) => arg("e", cell)).join("")}</m:mr>`).join("")}</m:m>`;
    }
    case "lines": return `<m:eqArr>${props("eqArr")}${node.rows.map((row) => arg("e", row)).join("")}</m:eqArr>`;
    case "func": return `<m:func>${props("func")}${arg("fName", node.name)}${arg("e", node.e)}</m:func>`;
    case "accent": return `<m:acc>${props("acc", val("chr", node.chr))}${arg("e", node.e)}</m:acc>`;
    case "bar": return `<m:bar>${props("bar", val("pos", node.top ? "top" : "bot"))}${arg("e", node.e)}</m:bar>`;
    case "brace": {
      const inner = node.top ? val("chr", "⏞") + val("pos", "top") + val("vertJc", "bot") : val("chr", "⏟");
      return `<m:groupChr>${props("groupChr", inner)}${arg("e", node.e)}</m:groupChr>`;
    }
    case "limit": {
      const name = node.top ? "limUpp" : "limLow";
      return `<m:${name}>${props(name)}${arg("e", node.base)}${arg("lim", node.lim)}</m:${name}>`;
    }
    case "box": return `<m:borderBox>${props("borderBox")}${arg("e", node.e)}</m:borderBox>`;
    case "raw": return node.xml;
  }
}

export function toOmml(row: Row, display: boolean): string {
  const math = `<m:oMath>${row.map(write).join("")}</m:oMath>`;
  return display ? `<m:oMathPara>${math}</m:oMathPara>` : math;
}

// ------------------------------------------------------------------ reading

const NAMESPACES = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="r" xmlns:a="a" xmlns:wp="wp" xmlns:mc="mc" xmlns:w14="w14"';
const local = (element: Element) => element.localName.replace(/^.*:/, "");
const childrenOf = (element: Element | undefined, name?: string): Element[] =>
  element ? [...element.children].filter((child) => !name || local(child) === name) : [];
const childOf = (element: Element | undefined, name: string): Element | undefined => childrenOf(element, name)[0];

function property(element: Element, name: string): string | null {
  const found = childOf(childOf(element, `${local(element)}Pr`), name);
  return found ? found.getAttribute("m:val") ?? found.getAttribute("val") ?? "" : null;
}
const isOn = (value: string | null) => value !== null && !["0", "false", "off"].includes(value);

const inside = (element: Element, name: string): Row => readAll(childOf(element, name));
/** Absent and empty differ: an empty limit is a box to fill. */
const optional = (element: Element, name: string, hidden: string): Row | undefined => (isOn(property(element, hidden)) ? undefined : inside(element, name));

/** The inverse of `writeRun`. Upright digits and operators look like any other. */
function readRun(text: string, scr: string, sty: string): Row {
  const alphabet = alphabetWith(scr, sty);
  if (!alphabet) {
    if (sty !== "p") return [{ t: "run", text }];
    return text.split(/([A-Za-zΑ-Ωα-ω][A-Za-zΑ-Ωα-ω\d ]*)/u).flatMap((part, index): Row =>
      (part ? [{ t: "run", text: part, ...(index % 2 && { style: "roman" as const }) }] : []));
  }
  return [...text].map((char): MathItem => {
    const own = toAlphabet(alphabet, char);
    const style: RunStyle | undefined = own === char && char.trim() && sty.startsWith("b") && !FROM_ALPHABET.has(char) ? "bold" : undefined;
    return { t: "run", text: own, ...(style && { style }) };
  });
}

function read(element: Element): Row {
  const e = () => inside(element, "e");
  switch (local(element)) {
    case "oMathPara": {
      const lines = childrenOf(element, "oMath").map(readAll);
      return lines.length > 1 ? [{ t: "lines", rows: lines }] : lines[0] ?? [];
    }
    case "oMath": return readAll(element);
    case "r": {
      const text = childrenOf(element, "t").map((item) => item.textContent ?? "").join("");
      if (!text) return [];
      if (childOf(childOf(element, "rPr"), "nor")) return [{ t: "run", text, style: "text" }];
      return readRun(text, property(element, "scr") || "roman", property(element, "sty") || "i");
    }
    case "f": {
      const type = property(element, "type");
      return [{ t: "frac", num: inside(element, "num"), den: inside(element, "den"), ...(type === "lin" || type === "skw" ? { kind: "lin" as const } : type === "noBar" ? { kind: "noBar" as const } : {}) }];
    }
    case "sSup": return [{ t: "script", base: e(), sup: inside(element, "sup") }];
    case "sSub": return [{ t: "script", base: e(), sub: inside(element, "sub") }];
    case "sSubSup": return [{ t: "script", base: e(), sub: inside(element, "sub"), sup: inside(element, "sup") }];
    case "rad": {
      const deg = isOn(property(element, "degHide")) ? [] : inside(element, "deg");
      return [{ t: "rad", ...(deg.length && { deg }), e: e() }];
    }
    case "nary": {
      const chr = property(element, "chr") || "∫";
      const under = property(element, "limLoc") === "undOvr" || (property(element, "limLoc") === null && SUM_LIKE.test(chr));
      const [sub, sup] = [optional(element, "sub", "subHide"), optional(element, "sup", "supHide")];
      return [{ t: "nary", chr, ...(sub && { sub }), ...(sup && { sup }), ...(under !== SUM_LIKE.test(chr) && { limits: under }), e: e() }];
    }
    case "d": {
      const separator = property(element, "sepChr");
      return [{
        t: "delim", open: property(element, "begChr") ?? "(", close: property(element, "endChr") ?? ")",
        parts: childrenOf(element, "e").map(readAll), ...(separator && separator !== "|" && { separator }),
      }];
    }
    case "m": return [{ t: "matrix", rows: childrenOf(element, "mr").map((row) => childrenOf(row, "e").map(readAll)) }];
    case "eqArr": return [{ t: "lines", rows: childrenOf(element, "e").map(readAll) }];
    case "func": return [{ t: "func", name: inside(element, "fName"), e: e() }];
    case "acc": return [{ t: "accent", chr: property(element, "chr") || "\u0302", e: e() }];
    case "bar": return [{ t: "bar", top: property(element, "pos") === "top", e: e() }];
    case "groupChr": {
      const chr = property(element, "chr") || "⏟";
      return chr === "⏞" || chr === "⏟" ? [{ t: "brace", top: chr === "⏞", e: e() }] : [raw(element)];
    }
    case "limLow": return [{ t: "limit", base: e(), lim: inside(element, "lim"), top: false }];
    case "limUpp": return [{ t: "limit", base: e(), lim: inside(element, "lim"), top: true }];
    case "borderBox": return [{ t: "box", e: e() }];
    case "box": return e();
    default: return [raw(element)];
  }
}

const raw = (element: Element): MathItem => ({
  t: "raw", xml: new XMLSerializer().serializeToString(element).replace(/ xmlns(?::\w+)?="[^"]*"/g, ""),
});

function readAll(element: Element | undefined): Row {
  const row: Row = [];
  for (const child of childrenOf(element)) {
    if (local(child).endsWith("Pr")) continue;
    for (const item of read(child)) {
      const last = row.at(-1);
      if (item.t === "run" && last?.t === "run" && last.style === item.style) row[row.length - 1] = { ...last, text: last.text + item.text };
      else row.push(item);
    }
  }
  return row;
}

export function fromOmml(omml: string): Row {
  const xml = new DOMParser().parseFromString(`<root ${NAMESPACES}>${omml.replace(/<\?xml[^>]*\?>/, "")}</root>`, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) return [];
  return readAll(xml.documentElement);
}
