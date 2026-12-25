/** Pieces of the palette. `sample` is what the button draws when the snippet has gaps. */
export interface Piece { snippet: string; sample?: string }
const names = (text: string): Piece[] => text.split(" ").map((name) => ({ snippet: `\\${name} ` }));
const functions = (text: string): Piece[] => text.split(" ").map((name) => ({ snippet: `\\${name} `, sample: `\\${name}` }));

export const PALETTE = {
  structures: [
    { snippet: "\\frac{}{}", sample: "\\frac{a}{b}" }, { snippet: "{}^{}", sample: "x^{n}" }, { snippet: "{}_{}", sample: "x_{i}" }, { snippet: "{}_{}^{}", sample: "x_{i}^{n}" },
    { snippet: "\\sqrt{}", sample: "\\sqrt{x}" }, { snippet: "\\sqrt[]{}", sample: "\\sqrt[n]{x}" }, { snippet: "\\sum_{}^{}{}", sample: "\\sum_{i}^{n}" }, { snippet: "\\int_{}^{}{}", sample: "\\int_{a}^{b}" },
    { snippet: "\\prod_{}^{}{}", sample: "\\prod_{i}^{n}" }, { snippet: "\\lim_{}", sample: "\\lim_{x}" }, { snippet: "\\left({}\\right)", sample: "\\left(x\\right)" }, { snippet: "\\left[{}\\right]", sample: "\\left[x\\right]" },
    { snippet: "\\left|{}\\right|", sample: "\\left|x\\right|" }, { snippet: "\\begin{pmatrix}{}&{}\\\\{}&{}\\end{pmatrix}", sample: "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}" },
    { snippet: "\\begin{cases}{}&{}\\\\{}&{}\\end{cases}", sample: "\\begin{cases}a\\\\b\\end{cases}" }, { snippet: "\\binom{}{}", sample: "\\binom{n}{k}" },
    { snippet: "\\hat{}", sample: "\\hat{x}" }, { snippet: "\\bar{}", sample: "\\bar{x}" }, { snippet: "\\vec{}", sample: "\\vec{x}" }, { snippet: "\\text{}", sample: "\\text{abc}" },
  ],
  greek: names("alpha beta gamma delta varepsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega"),
  operators: names("pm mp times div cdot ast circ cup cap setminus vee wedge oplus otimes infty partial nabla forall exists neg emptyset angle degree ldots cdots prime"),
  relations: names("leq geq neq approx equiv sim cong propto ll gg in notin subset supset subseteq supseteq perp parallel mid models"),
  arrows: names("to leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow mapsto uparrow downarrow rightleftharpoons"),
  functions: functions("sin cos tan arcsin arccos arctan sinh cosh ln log exp max min det"),
} satisfies Record<string, Piece[]>;
export type PaletteTab = keyof typeof PALETTE;

/** Gaps are empty braces or brackets. Position inside the next one, or -1. */
export function nextGap(source: string, from: number): number {
  const at = source.slice(from).search(/\{\}|\[\]/);
  return at < 0 ? -1 : from + at + 1;
}
export interface Typed { source: string; from: number; to: number }
/** Writes a piece over the selection; what was selected goes into its first gap. */
export function writePiece({ source, from, to }: Typed, piece: Piece): Typed {
  const picked = source.slice(from, to);
  let { snippet } = piece;
  // "{}^{}" next to something already written is only "^{}".
  if (snippet.startsWith("{}") && !picked && /[^\s{([&]$/.test(source.slice(0, from))) snippet = snippet.slice(2);
  const gap = nextGap(snippet, 0);
  if (picked && gap >= 0) snippet = snippet.slice(0, gap) + picked + snippet.slice(gap);
  // A command runs into the letter before it only when there is no space.
  const lead = /\\[a-zA-Z]+$/.test(source.slice(0, from)) && /^[a-zA-Z]/.test(snippet) ? " " : "";
  const next = source.slice(0, from) + lead + snippet + (picked && gap < 0 ? picked : "") + source.slice(to);
  const start = from + lead.length;
  const caret = nextGap(next.slice(0, start + snippet.length), start);
  const end = caret >= 0 ? caret : start + snippet.length;
  return { source: next, from: end, to: end };
}
