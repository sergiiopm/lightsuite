/** Office Math (OMML) to MathML, for display only. The OMML in the document is never changed. */

const OPERATOR = /^[+\-−*/=<>≤≥≠±×÷·∓∑∏∫∬∭∮⋃⋂⋁⋀→←↔⇒⇐⇔∈∉⊂⊃⊆⊇∪∩∧∨∀∃¬,;:!|‖(){}[\]⟨⟩⌈⌉⌊⌋′″∂∇∞…⋯]$/u;
const LARGE = /[∑∏∐⋃⋂⋁⋀]/u;
const ACCENTS: Record<string, string> = { "\u0302": "^", "\u0303": "~", "\u0304": "¯", "\u0305": "¯", "\u20D7": "→", "\u0307": "˙", "\u0308": "¨", "\u030C": "ˇ", "\u0306": "˘", "\u0301": "´", "\u0300": "`" };

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const local = (element: Element) => element.localName.replace(/^.*:/, "");
const children = (element: Element | undefined | null, name?: string): Element[] =>
  element ? Array.from(element.children).filter((child) => !name || local(child) === name) : [];
const child = (element: Element | undefined | null, name: string): Element | undefined => children(element, name)[0];

/** `m:val` of a property such as `naryPr/chr`. Missing value on an existing on/off element means on. */
function property(element: Element, group: string, name: string): string | null {
  const found = child(child(element, group), name);
  if (!found) return null;
  return found.getAttribute("m:val") ?? found.getAttribute("val") ?? "";
}
const isOn = (value: string | null) => value !== null && !["0", "false", "off"].includes(value);

const row = (content: string) => `<mrow>${content}</mrow>`;
const inner = (element: Element | undefined): string => children(element).map(convert).join("");
const argument = (element: Element, name: string): string => row(inner(child(element, name)));
const operator = (text: string, attrs = "") => `<mo${attrs}>${escape(text)}</mo>`;

function runText(element: Element): string {
  const text = children(element, "t").map((item) => item.textContent ?? "").join("");
  const plain = property(element, "rPr", "sty") === "p" || child(child(element, "rPr"), "nor");
  if (child(child(element, "rPr"), "nor")) return `<mtext>${escape(text)}</mtext>`;
  let result = "";
  for (const [token] of text.matchAll(/\d+(?:[.,]\d+)*|\s+|./gsu)) {
    if (/^\d/.test(token)) result += `<mn>${token}</mn>`;
    else if (/^\s/.test(token)) result += `<mspace width="${0.25 * token.length}em"/>`;
    else if (OPERATOR.test(token)) result += operator(token);
    else result += `<mi${plain ? ' mathvariant="normal"' : ""}>${escape(token)}</mi>`;
  }
  return result;
}

function nary(element: Element): string {
  const symbol = property(element, "naryPr", "chr") || "∫";
  const limits = property(element, "naryPr", "limLoc") ?? (LARGE.test(symbol) ? "undOvr" : "subSup");
  const sub = isOn(property(element, "naryPr", "subHide")) ? null : argument(element, "sub");
  const sup = isOn(property(element, "naryPr", "supHide")) ? null : argument(element, "sup");
  const base = operator(symbol, ' largeop="true"');
  const [both, under, over] = limits === "undOvr" ? ["munderover", "munder", "mover"] : ["msubsup", "msub", "msup"];
  let head = base;
  if (sub !== null && sup !== null) head = `<${both}>${base}${sub}${sup}</${both}>`;
  else if (sub !== null) head = `<${under}>${base}${sub}</${under}>`;
  else if (sup !== null) head = `<${over}>${base}${sup}</${over}>`;
  return row(head + argument(element, "e"));
}

function delimiters(element: Element): string {
  const open = property(element, "dPr", "begChr") ?? "(";
  const close = property(element, "dPr", "endChr") ?? ")";
  const separator = property(element, "dPr", "sepChr") ?? "|";
  const fence = (text: string) => (text ? operator(text, ' fence="true" stretchy="true"') : "");
  const parts = children(element, "e").map((item) => row(inner(item)));
  return row(fence(open) + parts.join(operator(separator, ' separator="true" stretchy="true"')) + fence(close));
}

const table = (rows: string[][], align = "") =>
  `<mtable${align}>${rows.map((cells) => `<mtr>${cells.map((cell) => `<mtd>${cell}</mtd>`).join("")}</mtr>`).join("")}</mtable>`;

const CONVERTERS: Record<string, (element: Element) => string> = {
  oMathPara: (element) => children(element, "oMath").map(convert).join('<mspace linebreak="newline"/>'),
  oMath: (element) => row(inner(element)),
  r: runText,
  f: (element) => {
    const type = property(element, "fPr", "type");
    const [num, den] = [argument(element, "num"), argument(element, "den")];
    if (type === "lin") return row(num + operator("/") + den);
    return `<mfrac${type === "noBar" ? ' linethickness="0"' : ""}>${num}${den}</mfrac>`;
  },
  sSup: (element) => `<msup>${argument(element, "e")}${argument(element, "sup")}</msup>`,
  sSub: (element) => `<msub>${argument(element, "e")}${argument(element, "sub")}</msub>`,
  sSubSup: (element) => `<msubsup>${argument(element, "e")}${argument(element, "sub")}${argument(element, "sup")}</msubsup>`,
  sPre: (element) => `<mmultiscripts>${argument(element, "e")}<mprescripts/>${argument(element, "sub")}${argument(element, "sup")}</mmultiscripts>`,
  rad: (element) => {
    const degree = inner(child(element, "deg"));
    return isOn(property(element, "radPr", "degHide")) || !degree
      ? `<msqrt>${argument(element, "e")}</msqrt>`
      : `<mroot>${argument(element, "e")}${row(degree)}</mroot>`;
  },
  nary,
  d: delimiters,
  m: (element) => table(children(element, "mr").map((line) => children(line, "e").map((cell) => row(inner(cell))))),
  eqArr: (element) => table(children(element, "e").map((line) => [row(inner(line))]), ' columnalign="left"'),
  func: (element) => row(argument(element, "fName") + operator("\u2061") + argument(element, "e")),
  fName: (element) => row(inner(element)),
  acc: (element) => {
    const symbol = property(element, "accPr", "chr") || "\u0302";
    return `<mover accent="true">${argument(element, "e")}${operator(ACCENTS[symbol] ?? symbol)}</mover>`;
  },
  bar: (element) => property(element, "barPr", "pos") === "top"
    ? `<mover>${argument(element, "e")}${operator("¯", ' stretchy="true"')}</mover>`
    : `<munder>${argument(element, "e")}${operator("_", ' stretchy="true"')}</munder>`,
  groupChr: (element) => {
    const symbol = operator(property(element, "groupChrPr", "chr") || "⏟", ' stretchy="true"');
    return property(element, "groupChrPr", "pos") === "top"
      ? `<mover>${argument(element, "e")}${symbol}</mover>`
      : `<munder>${argument(element, "e")}${symbol}</munder>`;
  },
  limLow: (element) => `<munder>${argument(element, "e")}${argument(element, "lim")}</munder>`,
  limUpp: (element) => `<mover>${argument(element, "e")}${argument(element, "lim")}</mover>`,
  box: (element) => argument(element, "e"),
  borderBox: (element) => `<mrow style="border:1px solid;padding:.15em">${inner(child(element, "e"))}</mrow>`,
  phant: (element) => (property(element, "phantPr", "show") === "0" ? `<mphantom>${argument(element, "e")}</mphantom>` : argument(element, "e")),
};

/** Unknown elements show their content, so nothing disappears silently. */
function convert(element: Element): string {
  const name = local(element);
  if (name.endsWith("Pr")) return "";
  return (CONVERTERS[name] ?? inner)(element);
}

export function ommlToMathml(omml: string, display = false): string {
  // Fragments cut from document.xml have no namespace declarations of their own.
  const wrapped = `<root xmlns:m="m" xmlns:w="w" xmlns:r="r" xmlns:w14="w14" xmlns:mc="mc" xmlns:a="a" xmlns:wp="wp">${omml.replace(/<\?xml[^>]*\?>/, "")}</root>`;
  const parsed = new DOMParser().parseFromString(wrapped, "application/xml");
  if (parsed.querySelector("parsererror")) return "";
  const content = children(parsed.documentElement).map(convert).join("");
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display ? "block" : "inline"}">${content}</math>`;
}
