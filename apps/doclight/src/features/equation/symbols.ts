/** LaTeX names and the characters they stand for. */
const list = (text: string): [string, string][] =>
  text.trim().split(/\s+/).map((item) => {
    const at = item.indexOf("=");
    return [item.slice(0, at), item.slice(at + 1)] as [string, string];
  });

const GREEK = list(`alpha=α beta=β gamma=γ delta=δ epsilon=ϵ varepsilon=ε zeta=ζ eta=η theta=θ vartheta=ϑ iota=ι kappa=κ
  lambda=λ mu=μ nu=ν xi=ξ omicron=ο pi=π varpi=ϖ rho=ρ varrho=ϱ sigma=σ varsigma=ς tau=τ upsilon=υ phi=ϕ varphi=φ chi=χ psi=ψ
  omega=ω Gamma=Γ Delta=Δ Theta=Θ Lambda=Λ Xi=Ξ Pi=Π Sigma=Σ Upsilon=Υ Phi=Φ Psi=Ψ Omega=Ω`);

const RELATIONS = list(`leq=≤ geq=≥ neq=≠ approx=≈ equiv=≡ sim=∼ simeq=≃ cong=≅ propto=∝ ll=≪ gg=≫ in=∈ notin=∉ ni=∋ subset=⊂
  supset=⊃ subseteq=⊆ supseteq=⊇ perp=⊥ parallel=∥ mid=∣ prec=≺ succ=≻ vdash=⊢ models=⊨ to=→ leftarrow=← leftrightarrow=↔
  Rightarrow=⇒ Leftarrow=⇐ Leftrightarrow=⇔ mapsto=↦ uparrow=↑ downarrow=↓ rightleftharpoons=⇌ coloneqq=≔ longrightarrow=⟶`);

const ADDITIVE = list("pm=± mp=∓ cup=∪ cap=∩ setminus=∖ vee=∨ wedge=∧ oplus=⊕ ominus=⊖");

const OTHER = list(`times=× div=÷ cdot=⋅ ast=∗ star=⋆ circ=∘ bullet=∙ otimes=⊗ infty=∞ partial=∂ nabla=∇ forall=∀ exists=∃
  nexists=∄ neg=¬ emptyset=∅ hbar=ℏ ell=ℓ Re=ℜ Im=ℑ aleph=ℵ angle=∠ triangle=△ square=□ ldots=… cdots=⋯ vdots=⋮ ddots=⋱
  prime=′ degree=° therefore=∴ because=∵ dagger=† ddagger=‡ langle=⟨ rangle=⟩ lfloor=⌊ rfloor=⌋ lceil=⌈ rceil=⌉ Vert=‖ backslash=∖`);

const ALIASES: Record<string, string> = {
  le: "leq", ge: "geq", ne: "neq", rightarrow: "to", gets: "leftarrow", implies: "Rightarrow", iff: "Leftrightarrow",
  land: "wedge", lor: "vee", lnot: "neg", dots: "ldots", varnothing: "emptyset", "|": "Vert", lvert: "vert", rvert: "vert",
};

export const SYMBOLS: ReadonlyMap<string, string> = (() => {
  const map = new Map([...GREEK, ...RELATIONS, ...ADDITIVE, ...OTHER, ["vert", "|"]] as [string, string][]);
  for (const [alias, name] of Object.entries(ALIASES)) map.set(alias, map.get(name)!);
  return map;
})();

/** The preferred name of each character, for writing LaTeX back. */
export const NAMES: ReadonlyMap<string, string> = new Map(
  [...OTHER, ...ADDITIVE, ...RELATIONS, ...GREEK].map(([name, char]) => [char, name]),
);

/** Where the operand of a sum or an integral ends. */
export const ENDS_OPERAND = new Set([..."=<>+-−,;", ...RELATIONS.map(([, char]) => char), ...ADDITIVE.map(([, char]) => char)]);

export const NARY: Record<string, string> = {
  sum: "∑", prod: "∏", coprod: "∐", int: "∫", iint: "∬", iiint: "∭", oint: "∮", bigcup: "⋃", bigcap: "⋂", bigvee: "⋁", bigwedge: "⋀",
};
export const NARY_NAMES = new Map(Object.entries(NARY).map(([name, char]) => [char, name]));

/** Functions set upright. Those in the second list take their limits below. */
export const FUNCTIONS = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "lg", "exp", "arg",
  "deg", "dim", "hom", "ker",
]);
export const LIMIT_FUNCTIONS = new Set(["lim", "max", "min", "sup", "inf", "det", "gcd", "Pr", "limsup", "liminf"]);

export const ACCENTS: Record<string, string> = {
  hat: "\u0302", widehat: "\u0302", tilde: "\u0303", widetilde: "\u0303", vec: "\u20D7", dot: "\u0307", ddot: "\u0308",
  check: "\u030C", breve: "\u0306", acute: "\u0301", grave: "\u0300",
};
export const ACCENT_NAMES = new Map(Object.entries(ACCENTS).reverse().map(([name, char]) => [char, name]));

export const MATRIX_FENCES: Record<string, [string, string]> = {
  matrix: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"],
};

const HOLES: Record<string, Record<string, string>> = {
  mathbb: { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" },
  mathcal: { B: "ℬ", E: "ℰ", F: "ℱ", H: "ℋ", I: "ℐ", L: "ℒ", M: "ℳ", R: "ℛ", e: "ℯ", g: "ℊ", l: "ℓ", o: "ℴ" },
  mathfrak: { C: "ℭ", H: "ℌ", I: "ℑ", R: "ℜ", Z: "ℨ" },
};
interface Alphabet {
  /** How Office Math says it, with plain letters: `m:scr` and `m:sty`. */
  scr: string;
  sty: "p" | "b" | "i" | "bi";
  /** First code point of A and a, then of 0, Α and α when it has them. */
  upper: number;
  lower: number;
  digit?: number;
  greek?: [upper: number, lower: number];
  /** The alphabet its digits come from. */
  digits?: string;
}
export const ALPHABETS: Readonly<Record<string, Alphabet>> = {
  mathbf: { scr: "roman", sty: "b", upper: 0x1d400, lower: 0x1d41a, digit: 0x1d7ce, greek: [0x1d6a8, 0x1d6c2] },
  boldsymbol: { scr: "roman", sty: "bi", upper: 0x1d468, lower: 0x1d482, digits: "mathbf", greek: [0x1d71c, 0x1d736] },
  mathbb: { scr: "double-struck", sty: "p", upper: 0x1d538, lower: 0x1d552, digit: 0x1d7d8 },
  mathcal: { scr: "script", sty: "p", upper: 0x1d49c, lower: 0x1d4b6 },
  mathbfcal: { scr: "script", sty: "b", upper: 0x1d4d0, lower: 0x1d4ea, digits: "mathbf" },
  mathfrak: { scr: "fraktur", sty: "p", upper: 0x1d504, lower: 0x1d51e },
  mathbffrak: { scr: "fraktur", sty: "b", upper: 0x1d56c, lower: 0x1d586, digits: "mathbf" },
  mathsf: { scr: "sans-serif", sty: "p", upper: 0x1d5a0, lower: 0x1d5ba, digit: 0x1d7e2 },
  mathsfit: { scr: "sans-serif", sty: "i", upper: 0x1d608, lower: 0x1d622, digits: "mathsf" },
  mathbfsf: { scr: "sans-serif", sty: "b", upper: 0x1d5d4, lower: 0x1d5ee, digit: 0x1d7ec, greek: [0x1d756, 0x1d770] },
  mathbfsfit: { scr: "sans-serif", sty: "bi", upper: 0x1d63c, lower: 0x1d656, digits: "mathbfsf", greek: [0x1d790, 0x1d7aa] },
  mathtt: { scr: "monospace", sty: "p", upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6 },
};
const ALPHABET_ALIASES: Record<string, string> = { bm: "boldsymbol", pmb: "boldsymbol", mathscr: "mathcal" };
export const alphabetOf = (command: string): string | null => {
  const name = ALPHABET_ALIASES[command] ?? command;
  return Object.hasOwn(ALPHABETS, name) ? name : null;
};

/** The alphabet of a run with these properties. Only bold and sans-serif letters come in several styles. */
export function alphabetWith(scr: string, sty: string): string | null {
  const names = Object.keys(ALPHABETS).filter((name) => ALPHABETS[name].scr === scr);
  const bold = sty === "b" || sty === "bi";
  return names.find((name) => ALPHABETS[name].sty === sty)
    ?? names.find((name) => scr !== "roman" && ALPHABETS[name].sty === (bold ? "b" : "p"))
    ?? names.find((name) => ALPHABETS[name].sty === "p") ?? null;
}

/** A letter of another alphabet has its own character, and the tree keeps that one. */
export function toAlphabet(name: string, char: string): string {
  const hole = HOLES[name]?.[char];
  if (hole) return hole;
  const { upper, lower, digit, greek, digits } = ALPHABETS[name];
  const code = char.charCodeAt(0);
  if (char >= "A" && char <= "Z") return String.fromCodePoint(upper + code - 65);
  if (char >= "a" && char <= "z") return String.fromCodePoint(lower + code - 97);
  if (char >= "0" && char <= "9") return digit ? String.fromCodePoint(digit + code - 48) : digits ? toAlphabet(digits, char) : char;
  if (greek && char >= "Α" && char <= "Ω") return String.fromCodePoint(greek[0] + code - 0x391);
  if (greek && char >= "α" && char <= "ω") return String.fromCodePoint(greek[1] + code - 0x3b1);
  return char;
}

const PLAIN = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρςστυφχψω"];
export const FROM_ALPHABET: ReadonlyMap<string, [name: string, char: string]> = (() => {
  const map = new Map<string, [string, string]>();
  for (const name of Object.keys(ALPHABETS)) {
    for (const char of PLAIN) {
      const styled = toAlphabet(name, char);
      if (styled !== char && !map.has(styled)) map.set(styled, [name, char]);
    }
  }
  return map;
})();
