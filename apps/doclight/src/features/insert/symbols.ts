export const SYMBOL_SETS = {
  punctuation: "\u00a0\u2003\u2002\u2009–—…·•¶§†‡‰′″‘’“”‚„‹›«»¿¡¦|‖‑",
  currency: "€$£¥¢₿₩₽₹₺₴₪₫₦₱฿₡₲₵¤",
  math: "±×÷−≠≈≤≥∞√∛∑∏∫∬∮∂∇∆∈∉∋⊂⊃⊆⊇∪∩∅∀∃∄¬∧∨⊕⊗⊥∥∠∴∵∝≡≅∼⟨⟩⌊⌋⌈⌉½⅓⅔¼¾⅛⅜⅝⅞¹²³⁴ⁿ₀₁₂₃°µ",
  arrows: "←→↑↓↔↕↖↗↘↙⇐⇒⇑⇓⇔⇕↦↩↪↺↻⇄⇅⟵⟶⟷➔➜",
  greek: "αβγδεζηθικλμνξοπρστυφχψωΓΔΘΛΞΠΣΦΨΩςϑϕϵ",
  latin: "ÁÉÍÓÚÜÑÇáéíóúüñçÀÈÌÒÙàèìòùÂÊÎÔÛâêîôûÄËÏÖäëïöÃÕãõÅåÆæØøŒœßŠšŽžČčĆćĐđŁłÝýÿªº",
  shapes: "✓✔✗✘☐☑☒■□▪▫●○◆◇▲△▼▽★☆►◄♠♣♥♦♪♫☎✉✂☀☂☺©®™℠№ℓ℮",
} as const;
export type SymbolSet = keyof typeof SYMBOL_SETS;
export const SPACES: Record<string, "nbsp" | "em" | "en" | "thin"> = { "\u00a0": "nbsp", "\u2003": "em", "\u2002": "en", "\u2009": "thin" };

/** "20AC", "U+20AC" or "0x20ac" to the character. */
export function fromCode(text: string): string | null {
  const code = Number.parseInt(/^\s*(?:U\+|0x|\\u)?([0-9a-f]{2,6})\s*$/i.exec(text)?.[1] ?? "", 16);
  if (!code || code < 0x20 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || (code >= 0x7f && code < 0xa0)) return null;
  return String.fromCodePoint(code);
}
