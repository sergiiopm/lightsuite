/** LaTeX to the equation tree and back. The parser never fails: what it cannot read becomes text and one error. */
import {
  ACCENTS, ACCENT_NAMES, ENDS_OPERAND, FROM_ALPHABET, FUNCTIONS, LIMIT_FUNCTIONS, MATRIX_FENCES, NAMES, NARY, NARY_NAMES, SYMBOLS,
  alphabetOf, toAlphabet,
} from "./symbols";
import type { MathItem, Row, RunStyle } from "./tree";

export interface LatexError {
  kind: "unknown" | "unclosed" | "unexpected";
  /** The command or character at fault. */
  text: string;
  at: number;
}
export interface ParsedLatex { row: Row; error: LatexError | null }

interface Token { kind: "command" | "char" | "space"; text: string; at: number }

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\\([A-Za-z]+|[^])|\s+|%[^\n]*|([^])/gu;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match[0].startsWith("%")) continue;
    if (match[1] !== undefined) tokens.push({ kind: "command", text: match[1], at: match.index });
    else if (match[2] !== undefined) tokens.push({ kind: "char", text: match[2], at: match.index });
    else tokens.push({ kind: "space", text: match[0], at: match.index });
  }
  return tokens;
}

const run = (text: string, style?: RunStyle): MathItem => (style ? { t: "run", text, style } : { t: "run", text });
const SPACES: Record<string, string> = { ",": "\u2009", ":": "\u205f", ";": "\u2004", " ": " ", quad: "\u2003", qquad: "\u2003\u2003", "!": "" };
const ESCAPED = new Set(["{", "}", "%", "$", "&", "#", "_"]);
const DELIMITERS: Record<string, string> = {
  langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", "|": "‖", Vert: "‖", vert: "|", lvert: "|", rvert: "|",
  "{": "{", "}": "}", lbrace: "{", rbrace: "}",
};
const DELIMITER_NAMES: Record<string, string> = {
  "⟨": "\\langle", "⟩": "\\rangle", "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil", "‖": "\\|", "{": "\\{", "}": "\\}", "": ".",
};
const OPENS = new Set(["(", "["]);
const CLOSES = new Set([")", "]"]);

class Parser {
  private at = 0;
  error: LatexError | null = null;
  private readonly tokens: Token[];

  constructor(private readonly source: string, private readonly raw: readonly string[]) {
    this.tokens = tokenize(source);
  }

  private fail(kind: LatexError["kind"], text: string, at = this.source.length) {
    this.error ??= { kind, text, at };
  }
  private peek(): Token | undefined {
    return this.tokens[this.at];
  }
  private skipSpace() {
    while (this.peek()?.kind === "space") this.at += 1;
  }
  private is(kind: Token["kind"], text: string): boolean {
    const token = this.peek();
    return token?.kind === kind && token.text === text;
  }
  private take(kind: Token["kind"], text: string): boolean {
    if (!this.is(kind, text)) return false;
    this.at += 1;
    return true;
  }

  document(): Row {
    const lines: Row[] = [];
    while (this.at < this.tokens.length) {
      lines.push(this.row(() => this.is("command", "\\")));
      if (!this.take("command", "\\")) break;
    }
    return lines.length > 1 ? [{ t: "lines", rows: lines }] : lines[0] ?? [];
  }

  /** Items until `stop`, the end, or something that closes an outer group. */
  row(stop: () => boolean): Row {
    const items: Row = [];
    for (;;) {
      this.skipSpace();
      const token = this.peek();
      if (!token || stop()) return items;
      if (token.kind === "char" && token.text === "}") {
        this.fail("unexpected", "}", token.at);
        this.at += 1;
        continue;
      }
      if (token.kind === "command" && (token.text === "right" || token.text === "end")) {
        this.fail("unexpected", `\\${token.text}`, token.at);
        this.at += 1;
        if (token.text === "right") this.delimiter();
        else this.name();
        continue;
      }
      const item = this.scripted(stop);
      if (item) push(items, item);
    }
  }

  private group(): Row {
    const start = this.tokens[this.at - 1].at;
    const row = this.row(() => this.is("char", "}"));
    if (!this.take("char", "}")) this.fail("unclosed", "{", start);
    return row;
  }

  /** `{…}` or a single item. */
  private argument(): Row {
    this.skipSpace();
    if (this.take("char", "{")) return this.group();
    const token = this.peek();
    if (!token || (token.kind === "char" && "}&^_".includes(token.text)) || (token.kind === "command" && ["\\", "right", "end"].includes(token.text))) return [];
    const item = this.atom(() => false);
    return item ? [item].flat() : [];
  }

  private scripts(): { sub?: Row; sup?: Row; limits?: boolean } {
    const found: { sub?: Row; sup?: Row; limits?: boolean } = {};
    for (;;) {
      this.skipSpace();
      if (this.take("command", "limits")) found.limits = true;
      else if (this.take("command", "nolimits")) found.limits = false;
      else if (!found.sub && this.take("char", "_")) found.sub = this.argument();
      else if (!found.sup && this.take("char", "^")) found.sup = this.argument();
      else if (this.take("char", "'")) {
        let primes = "′";
        while (this.take("char", "'")) primes += "′";
        found.sup = [run(primes), ...(found.sup ?? [])];
        if (this.take("char", "^")) found.sup.push(...this.argument());
      } else return found;
    }
  }

  private scripted(stop: () => boolean): MathItem | Row | null {
    const token = this.peek()!;
    if (token.kind === "command") {
      if (NARY[token.text]) return this.nary(NARY[token.text], stop);
      if (FUNCTIONS.has(token.text) || LIMIT_FUNCTIONS.has(token.text) || token.text === "operatorname") return this.func(token.text, stop);
    }
    const before = this.at;
    const atom = token.kind === "char" && "^_'".includes(token.text) ? [] : this.atom(stop);
    const { sub, sup } = this.scripts();
    if (!sub && !sup) {
      if (this.at === before) this.at += 1;
      return atom;
    }
    const base = atom ? [atom].flat() : [];
    const only = base.length === 1 ? base[0] : null;
    if (only?.t === "brace") {
      const lim = only.top ? sup : sub;
      if (lim) {
        const limit: MathItem = { t: "limit", base, lim, top: only.top };
        const rest = only.top ? { sub } : { sup };
        return rest.sub || rest.sup ? { t: "script", base: [limit], ...rest } : limit;
      }
    }
    return { t: "script", base, ...(sub && { sub }), ...(sup && { sup }) };
  }

  private operand(stop: () => boolean): Row {
    this.skipSpace();
    if (this.take("char", "{")) return this.group();
    let depth = 0;
    return this.row(() => {
      const token = this.peek()!;
      if (stop() || (token.kind === "char" && "&}".includes(token.text)) || (token.kind === "command" && ["\\", "right", "end"].includes(token.text))) return true;
      const char = token.kind === "char" ? token.text : SYMBOLS.get(token.text) ?? "";
      if (OPENS.has(char)) depth += 1;
      if (CLOSES.has(char)) {
        if (!depth) return true;
        depth -= 1;
      }
      return depth === 0 && ENDS_OPERAND.has(char);
    });
  }

  private nary(chr: string, stop: () => boolean): MathItem {
    this.at += 1;
    const { sub, sup, limits } = this.scripts();
    return { t: "nary", chr, ...(sub && { sub }), ...(sup && { sup }), ...(limits !== undefined && { limits }), e: this.operand(stop) };
  }

  private func(name: string, stop: () => boolean): MathItem {
    this.at += 1;
    const takesLimits = LIMIT_FUNCTIONS.has(name) || (name === "operatorname" && this.take("char", "*"));
    const shown = name === "operatorname" ? this.plain() : name === "limsup" ? "lim sup" : name === "liminf" ? "lim inf" : name;
    const { sub, sup } = this.scripts();
    let head: Row = [run(shown, "roman")];
    if (takesLimits) {
      if (sub) head = [{ t: "limit", base: head, lim: sub, top: false }];
      if (sup) head = [{ t: "limit", base: head, lim: sup, top: true }];
    } else if (sub || sup) {
      head = [{ t: "script", base: head, ...(sub && { sub }), ...(sup && { sup }) }];
    }
    this.skipSpace();
    if (this.take("char", "{")) return { t: "func", name: head, e: this.group() };
    if (takesLimits) return { t: "func", name: head, e: this.operand(stop) };
    // `\sin(x)` takes the whole parenthesis; `\sin 2x y` takes what is written together.
    const e: Row = [];
    if (this.is("char", "(") || this.is("char", "[")) {
      let depth = 0;
      while (this.peek() && !stop()) {
        const token = this.peek()!;
        if (token.kind === "command" && ["\\", "right", "end"].includes(token.text)) break;
        if (token.kind === "char" && "&}".includes(token.text)) break;
        if (token.kind === "char" && OPENS.has(token.text)) depth += 1;
        const closes = token.kind === "char" && CLOSES.has(token.text);
        const item = this.scripted(stop);
        if (item) push(e, item);
        if (closes) depth -= 1;
        if (depth === 0) break;
        this.skipSpace();
      }
    } else {
      while (this.peek() && this.peek()!.kind !== "space" && !stop()) {
        const token = this.peek()!;
        const char = token.kind === "char" ? token.text : SYMBOLS.get(token.text) ?? "";
        if (ENDS_OPERAND.has(char) || CLOSES.has(char) || (token.kind === "char" && "&}".includes(char))) break;
        if (token.kind === "command" && (["\\", "right", "end"].includes(token.text) || NARY[token.text] || FUNCTIONS.has(token.text))) break;
        const item = this.scripted(stop);
        if (item) push(e, item);
      }
    }
    return { t: "func", name: head, e };
  }

  /** The text of `{…}` as written. */
  private plain(): string {
    this.skipSpace();
    if (!this.is("char", "{")) return "";
    const start = this.peek()!.at + 1;
    let depth = 0;
    while (this.peek()) {
      if (this.is("char", "{")) depth += 1;
      if (this.is("char", "}")) depth -= 1;
      const { at } = this.peek()!;
      this.at += 1;
      if (depth === 0) return this.source.slice(start, at).replace(/\\([{}%$&#_])/g, "$1");
    }
    this.fail("unclosed", "{", start - 1);
    return this.source.slice(start);
  }
  private name(): string {
    return this.plain();
  }

  private delimiter(): string {
    this.skipSpace();
    const token = this.peek();
    if (!token) return "";
    this.at += 1;
    if (token.kind === "char") return token.text === "." ? "" : token.text === "<" ? "⟨" : token.text === ">" ? "⟩" : token.text;
    return DELIMITERS[token.text] ?? "";
  }

  private fenced(start: number): MathItem {
    const open = this.delimiter();
    const parts: Row[] = [];
    const ends = () => this.is("command", "right") || this.is("command", "middle");
    do parts.push(this.row(ends)); while (this.take("command", "middle") && (this.delimiter(), true));
    let close = "";
    if (this.take("command", "right")) close = this.delimiter();
    else this.fail("unclosed", "\\left", start);
    return { t: "delim", open, close, parts };
  }

  private environment(start: number): MathItem | null {
    const name = this.name();
    const base = name.replace("*", "");
    const known = base in MATRIX_FENCES || ["cases", "aligned", "align", "gathered", "array", "smallmatrix"].includes(base);
    if (!known) this.fail("unknown", `\\begin{${name}}`, start);
    if (base === "array") this.argument();
    const rows: Row[][] = [[]];
    const cellEnds = () => this.is("char", "&") || this.is("command", "\\") || this.is("command", "end");
    while (this.peek()) {
      rows[rows.length - 1].push(this.row(cellEnds));
      if (this.take("char", "&")) continue;
      if (this.take("command", "\\")) {
        this.skipSpace();
        if (this.is("command", "end")) break;
        rows.push([]);
        continue;
      }
      break;
    }
    if (this.take("command", "end")) this.name();
    else this.fail("unclosed", `\\begin{${name}}`, start);
    if (base === "aligned" || base === "align" || base === "gathered") return { t: "lines", rows: rows.map((cells) => cells.flat()) };
    const width = Math.max(...rows.map((cells) => cells.length));
    const matrix: MathItem = { t: "matrix", rows: rows.map((cells) => [...cells, ...Array.from({ length: width - cells.length }, (): Row => [])]) };
    if (base === "cases") return { t: "delim", open: "{", close: "", parts: [[matrix]] };
    const [open, close] = MATRIX_FENCES[base] ?? ["", ""];
    return open ? { t: "delim", open, close, parts: [[matrix]] } : matrix;
  }

  private atom(stop: () => boolean): MathItem | Row | null {
    const token = this.peek();
    if (!token) return null;
    this.at += 1;
    if (token.kind === "char") {
      if (token.text === "{") return this.group();
      if (token.text === "-") return run("−");
      if (token.text === "~") return run("\u00a0");
      if (token.text === "&" || token.text === "$") return null;
      return run(token.text);
    }
    const { text: name } = token;
    if (SYMBOLS.has(name) && name !== "|") return run(SYMBOLS.get(name)!);
    if (name in SPACES) return SPACES[name] ? run(SPACES[name]) : null;
    if (ESCAPED.has(name)) return run(name);
    const alphabet = alphabetOf(name);
    if (alphabet) return this.argument().flatMap((item) => restyle(item, alphabet));
    if (ACCENTS[name]) return { t: "accent", chr: ACCENTS[name], e: this.argument() };
    switch (name) {
      case "frac": case "dfrac": case "tfrac": return { t: "frac", num: this.argument(), den: this.argument() };
      case "sfrac": return { t: "frac", kind: "lin", num: this.argument(), den: this.argument() };
      case "binom": return { t: "delim", open: "(", close: ")", parts: [[{ t: "frac", kind: "noBar", num: this.argument(), den: this.argument() }]] };
      case "sqrt": {
        this.skipSpace();
        const deg = this.take("char", "[") ? this.row(() => this.is("char", "]")) : null;
        if (deg && !this.take("char", "]")) this.fail("unclosed", "[", token.at);
        return { t: "rad", ...(deg && { deg }), e: this.argument() };
      }
      case "overline": case "bar": return { t: "bar", top: true, e: this.argument() };
      case "underline": return { t: "bar", top: false, e: this.argument() };
      case "overbrace": return { t: "brace", top: true, e: this.argument() };
      case "underbrace": return { t: "brace", top: false, e: this.argument() };
      case "overset": case "stackrel": {
        const lim = this.argument();
        return { t: "limit", base: this.argument(), lim, top: true };
      }
      case "underset": {
        const lim = this.argument();
        return { t: "limit", base: this.argument(), lim, top: false };
      }
      case "boxed": return { t: "box", e: this.argument() };
      case "text": case "textrm": case "mbox": return run(this.plain(), "text");
      case "mathrm": return run(this.plain(), "roman");
      case "mathit": return this.argument();
      case "left": return this.fenced(token.at);
      case "begin": return this.environment(token.at);
      case "displaystyle": case "limits": case "nolimits": return null;
      case "ooxml": {
        const xml = this.raw[Number(this.plain()) - 1];
        return xml ? { t: "raw", xml } : null;
      }
      default:
        if (NARY[name] || FUNCTIONS.has(name) || LIMIT_FUNCTIONS.has(name)) {
          this.at -= 1;
          return this.scripted(stop);
        }
        this.fail("unknown", `\\${name}`, token.at);
        return run(name);
    }
  }
}

/** `\boldsymbol` also makes operators bold, the other alphabets only have letters. */
function restyle(item: MathItem, alphabet: string): Row {
  if (item.t === "run") {
    const row: Row = [];
    for (const char of item.text) {
      const text = toAlphabet(alphabet, char);
      push(row, { ...item, text, ...(alphabet === "boldsymbol" && !item.style && text === char && char.trim() && { style: "bold" as const }) });
    }
    return row;
  }
  if (item.t === "script") return [{ ...item, base: item.base.flatMap((inner) => restyle(inner, alphabet)) }];
  return [item];
}

/** Neighbouring plain characters share a run, as Word writes them. */
function push(row: Row, item: MathItem | Row) {
  for (const next of [item].flat()) {
    const last = row.at(-1);
    if (next.t === "run" && last?.t === "run" && last.style === next.style) row[row.length - 1] = { ...last, text: last.text + next.text };
    else row.push(next);
  }
}

/** `raw` holds the Office Math that `\ooxml{n}` stands for. */
export function parseLatex(source: string, raw: readonly string[] = []): ParsedLatex {
  const parser = new Parser(source, raw);
  const row = parser.document();
  return { row, error: parser.error };
}

// ------------------------------------------------------------------ writing

const SPACE_NAMES: Record<string, string> = { "\u2009": "\\,", "\u205f": "\\:", "\u2004": "\\;", "\u2003": "\\quad ", "\u00a0": "~", " ": "\\ " };

function runLatex(text: string): string {
  let result = "";
  for (const char of text) {
    const styled = FROM_ALPHABET.get(char);
    const name = NAMES.get(char);
    if (SPACE_NAMES[char]) result += SPACE_NAMES[char];
    else if (char === "−") result += "-";
    else if (char === "·") result += "\\cdot ";
    else if (name) result += `\\${name} `;
    else if (styled) result += `\\${styled[0]}{${NAMES.has(styled[1]) ? `\\${NAMES.get(styled[1])} ` : styled[1]}}`;
    else if (char === "‖") result += "\\|";
    else if ("{}%$&#_".includes(char)) result += `\\${char}`;
    else if (char === "\\") result += "\\backslash ";
    else result += char;
  }
  return joined(result);
}

/** Neighbouring letters of an alphabet share its command. */
const joined = (latex: string): string =>
  latex.replace(/\\(math\w+|boldsymbol)\{([^{}]+)\}(?:\\\1\{([^{}]+)\})+/g, (all, name: string) =>
    `\\${name}{${[...all.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]).join("")}}`);

const braces = (row: Row, raw: string[]) => `{${write(row, raw).trimEnd()}}`;
/** One character or command needs no braces. */
function script(row: Row, raw: string[]): string {
  const text = write(row, raw).trimEnd();
  return [...text].length === 1 ? text : `{${text}}`;
}
const isSimple = (row: Row) => row.length === 1 && (row[0].t !== "run" || [...row[0].text].length === 1);

function item(node: MathItem, raw: string[]): string {
  switch (node.t) {
    case "run":
      if (node.style === "text") return `\\text{${node.text.replace(/[{}%$&#_]/g, "\\$&")}}`;
      if (node.style === "roman") return FUNCTIONS.has(node.text) || LIMIT_FUNCTIONS.has(node.text) ? `\\${node.text} ` : `\\mathrm{${node.text}}`;
      return node.style === "bold" ? `\\boldsymbol{${runLatex(node.text)}}` : runLatex(node.text);
    case "frac":
      return `\\${node.kind === "lin" ? "sfrac" : node.kind === "noBar" ? "binom" : "frac"}${braces(node.num, raw)}${braces(node.den, raw)}`;
    case "script": {
      const base = isSimple(node.base) && !["script", "nary", "func", "frac"].includes(node.base[0].t)
        ? write(node.base, raw).trimEnd() : `{${write(node.base, raw).trimEnd()}}`;
      return `${base}${node.sub ? `_${script(node.sub, raw)}` : ""}${node.sup ? `^${script(node.sup, raw)}` : ""}`;
    }
    case "rad": return `\\sqrt${node.deg?.length ? `[${write(node.deg, raw).trimEnd()}]` : ""}${braces(node.e, raw)}`;
    case "nary": {
      const limits = node.limits === undefined ? "" : node.limits ? "\\limits" : "\\nolimits";
      return `\\${NARY_NAMES.get(node.chr) ?? "sum"}${limits}${node.sub ? `_${script(node.sub, raw)}` : ""}${node.sup ? `^${script(node.sup, raw)}` : ""}${braces(node.e, raw)}`;
    }
    case "delim": {
      const [only] = node.parts;
      const inner = node.parts.length === 1 && only.length === 1 ? only[0] : null;
      if (inner?.t === "matrix") {
        const fence = Object.entries(MATRIX_FENCES).find(([, [open, close]]) => open && open === node.open && close === node.close)?.[0]
          ?? (node.open === "{" && !node.close ? "cases" : null);
        if (fence) return environment(fence, inner.rows, raw);
      }
      if (inner?.t === "frac" && inner.kind === "noBar" && node.open === "(" && node.close === ")") return item(inner, raw);
      const name = (char: string) => DELIMITER_NAMES[char] ?? char;
      return `\\left${name(node.open)} ${node.parts.map((part) => write(part, raw).trimEnd()).join(" \\middle| ")} \\right${name(node.close)}`;
    }
    case "matrix": return environment("matrix", node.rows, raw);
    case "lines": return `\\begin{aligned}${node.rows.map((row) => write(row, raw).trimEnd()).join(" \\\\ ")}\\end{aligned}`;
    case "func": {
      const { name } = node;
      return `${funcName(name, raw).trimEnd()}${braces(node.e, raw)}`;
    }
    case "accent": return `\\${ACCENT_NAMES.get(node.chr) ?? "hat"}${braces(node.e, raw)}`;
    case "bar": return `\\${node.top ? "overline" : "underline"}${braces(node.e, raw)}`;
    case "brace": return `\\${node.top ? "overbrace" : "underbrace"}${braces(node.e, raw)}`;
    case "limit":
      if (node.base.length === 1 && node.base[0].t === "brace" && node.base[0].top === node.top) return `${item(node.base[0], raw)}${node.top ? "^" : "_"}${script(node.lim, raw)}`;
      return `\\${node.top ? "overset" : "underset"}${braces(node.lim, raw)}${braces(node.base, raw)}`;
    case "box": return `\\boxed${braces(node.e, raw)}`;
    case "raw": return `\\ooxml{${raw.push(node.xml)}}`;
  }
}

function funcName(name: Row, raw: string[]): string {
  const [head] = name;
  if (name.length !== 1) return `\\operatorname{${plainText(name)}}`;
  if (head.t === "run") return FUNCTIONS.has(head.text) || LIMIT_FUNCTIONS.has(head.text) ? `\\${head.text}` : `\\operatorname{${head.text}}`;
  if (head.t === "limit") {
    const base = funcName(head.base, raw).replace("\\operatorname{", "\\operatorname*{");
    return `${base}${head.top ? "^" : "_"}${script(head.lim, raw)}`;
  }
  if (head.t === "script") {
    return `${funcName(head.base, raw)}${head.sub ? `_${script(head.sub, raw)}` : ""}${head.sup ? `^${script(head.sup, raw)}` : ""}`;
  }
  return `\\operatorname{${plainText(name)}}`;
}
const plainText = (row: Row): string => row.map((node) => (node.t === "run" ? node.text : "")).join("");

const environment = (name: string, rows: Row[][], raw: string[]) =>
  `\\begin{${name}}${rows.map((cells) => cells.map((cell) => write(cell, raw).trimEnd()).join(" & ")).join(" \\\\ ")}\\end{${name}}`;

function write(row: Row, raw: string[]): string {
  return joined(row.map((node) => item(node, raw)).join(""));
}

export function toLatex(row: Row): { latex: string; raw: string[] } {
  const raw: string[] = [];
  const only = row.length === 1 && row[0].t === "lines" ? row[0].rows : null;
  const latex = only ? only.map((line) => write(line, raw).trimEnd()).join(" \\\\\n") : write(row, raw);
  return { latex: latex.trim(), raw };
}
