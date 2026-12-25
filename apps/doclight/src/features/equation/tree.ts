/** An equation between its two forms, LaTeX and Office Math. A row is a list of these. */
export type Row = MathItem[];

/** Words, upright letters, or a symbol in bold. Letters of other alphabets are their own characters. */
export type RunStyle = "text" | "roman" | "bold";

export type MathItem =
  | { t: "run"; text: string; style?: RunStyle }
  | { t: "frac"; num: Row; den: Row; kind?: "noBar" | "lin" }
  | { t: "script"; base: Row; sub?: Row; sup?: Row }
  | { t: "rad"; e: Row; deg?: Row }
  | { t: "nary"; chr: string; sub?: Row; sup?: Row; e: Row; limits?: boolean }
  | { t: "delim"; open: string; close: string; parts: Row[]; separator?: string }
  | { t: "matrix"; rows: Row[][] }
  | { t: "lines"; rows: Row[] }
  | { t: "func"; name: Row; e: Row }
  | { t: "accent"; chr: string; e: Row }
  | { t: "bar"; top: boolean; e: Row }
  | { t: "brace"; top: boolean; e: Row }
  | { t: "limit"; base: Row; lim: Row; top: boolean }
  | { t: "box"; e: Row }
  /** Office Math without a LaTeX form. Kept as it is. */
  | { t: "raw"; xml: string };
