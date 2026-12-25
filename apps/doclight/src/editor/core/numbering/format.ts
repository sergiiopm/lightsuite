/** Text of a list label from its counters. Formats are the OOXML `w:numFmt` values. */
import type { NumberingLevel } from "@/model/document";

const ROMAN: [number, string][] = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"],
  [5, "V"], [4, "IV"], [1, "I"],
];

export function toRoman(value: number): string {
  if (value < 1 || value > 32767) return String(value);
  let rest = value;
  let text = "";
  for (const [amount, digits] of ROMAN) {
    while (rest >= amount) {
      text += digits;
      rest -= amount;
    }
  }
  return text;
}

/** Word repeats the letter after z: aa, bb, cc. */
function repeated(value: number, alphabet: string): string {
  if (value < 1) return String(value);
  const letters = [...alphabet];
  return letters[(value - 1) % letters.length].repeat(Math.floor((value - 1) / letters.length) + 1);
}

const LATIN = "abcdefghijklmnopqrstuvwxyz";
const RUSSIAN = "абвгдежзиклмнопрстуфхцчшщыэюя";
const GREEK = "αβγδεζηθικλμνξοπρστυφχψω";
const ARABIC_ALPHA = "أبتثجحخدذرزسشصضطظعغفقكلمنهوي";
const HEBREW = "אבגדהוזחטיכלמנסעפצקרשת";
const SYMBOLS = "*†‡§";
const AIUEO = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン";
const IROHA = "イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセスン";

const digits = (zero: number) => (value: number) =>
  String(value).replace(/\d/g, (digit) => String.fromCodePoint(zero + Number(digit)));

const CJK_DIGITS = "〇一二三四五六七八九";
const CJK_UNITS = ["", "十", "百", "千"];
function cjkCounting(value: number): string {
  if (value === 0) return "〇";
  if (value >= 10000) return [...String(value)].map((digit) => CJK_DIGITS[Number(digit)]).join("");
  const text = [...String(value)].map((digit, index, all) =>
    digit === "0" ? "〇" : CJK_DIGITS[Number(digit)] + CJK_UNITS[all.length - 1 - index]).join("");
  return text.replace(/〇+/g, "〇").replace(/〇$/, "").replace(/^一十/, "十");
}

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINALS: Record<string, string> = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth",
};

function cardinal(value: number): string {
  if (value < 20) return ONES[value];
  if (value < 100) return TENS[Math.floor(value / 10)] + (value % 10 ? `-${ONES[value % 10]}` : "");
  if (value < 1000) return `${ONES[Math.floor(value / 100)]} hundred${value % 100 ? ` ${cardinal(value % 100)}` : ""}`;
  return `${cardinal(Math.floor(value / 1000))} thousand${value % 1000 ? ` ${cardinal(value % 1000)}` : ""}`;
}
function ordinalText(value: number): string {
  return cardinal(value).replace(/[a-z]+$/, (word) => ORDINALS[word] ?? (word.endsWith("y") ? `${word.slice(0, -1)}ieth` : `${word}th`));
}
function ordinal(value: number): string {
  const tens = value % 100;
  if (tens >= 11 && tens <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
}
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const enclosed = (first: number, count: number) => (value: number) =>
  value >= 1 && value <= count ? String.fromCodePoint(first + value - 1) : String(value);

const FORMATTERS: Record<string, (value: number) => string> = {
  decimal: String,
  decimalZero: (value) => String(value).padStart(2, "0"),
  decimalFullWidth: digits(0xff10),
  decimalFullWidth2: digits(0xff10),
  decimalEnclosedCircle: enclosed(0x2460, 20),
  decimalEnclosedCircleChinese: enclosed(0x2460, 20),
  decimalEnclosedFullstop: enclosed(0x2488, 20),
  decimalEnclosedParen: enclosed(0x2474, 20),
  upperRoman: toRoman,
  lowerRoman: (value) => toRoman(value).toLowerCase(),
  upperLetter: (value) => repeated(value, LATIN.toUpperCase()),
  lowerLetter: (value) => repeated(value, LATIN),
  ordinal,
  cardinalText: (value) => capitalized(cardinal(value)),
  ordinalText: (value) => capitalized(ordinalText(value)),
  hex: (value) => value.toString(16).toUpperCase(),
  chicago: (value) => repeated(value, SYMBOLS),
  numberInDash: (value) => `- ${value} -`,
  russianLower: (value) => repeated(value, RUSSIAN),
  russianUpper: (value) => repeated(value, RUSSIAN.toUpperCase()),
  greekLower: (value) => repeated(value, GREEK),
  greekUpper: (value) => repeated(value, GREEK.toUpperCase()),
  arabicAlpha: (value) => repeated(value, ARABIC_ALPHA),
  arabicAbjad: (value) => repeated(value, ARABIC_ALPHA),
  hebrew1: (value) => repeated(value, HEBREW),
  hebrew2: (value) => repeated(value, HEBREW),
  hindiNumbers: digits(0x966),
  thaiNumbers: digits(0xe50),
  aiueo: (value) => repeated(value, AIUEO),
  aiueoFullWidth: (value) => repeated(value, AIUEO),
  iroha: (value) => repeated(value, IROHA),
  irohaFullWidth: (value) => repeated(value, IROHA),
  ideographDigital: (value) => [...String(value)].map((digit) => CJK_DIGITS[Number(digit)]).join(""),
  japaneseCounting: cjkCounting,
  japaneseDigitalTenThousand: cjkCounting,
  chineseCounting: cjkCounting,
  chineseCountingThousand: cjkCounting,
  taiwaneseCounting: cjkCounting,
  taiwaneseCountingThousand: cjkCounting,
  ideographTraditional: (value) => repeated(value, "甲乙丙丁戊己庚辛壬癸"),
  ideographZodiac: (value) => repeated(value, "子丑寅卯辰巳午未申酉戌亥"),
  none: () => "",
};

export const formatNumber = (value: number, format: string): string => (FORMATTERS[format] ?? String)(value);

/** Bullets in the private area of Symbol and Wingdings, as characters every font has. */
const GLYPHS: Record<string, Record<number, string>> = {
  symbol: { 0xb7: "•", 0x2d: "−", 0xae: "→", 0xa8: "♦", 0xde: "⇒" },
  wingdings: {
    0x6c: "●", 0x6e: "■", 0x6f: "□", 0x71: "❑", 0x72: "❒", 0x75: "◆", 0x76: "❖", 0x77: "⬥", 0x9f: "•", 0xa7: "▪",
    0xa8: "◻", 0xb7: "•", 0xd8: "➢", 0xe0: "→", 0xe8: "➔", 0xf0: "⇨", 0xfb: "✗", 0xfc: "✓", 0xfe: "☑", 0x46: "☞",
  },
};
const isSymbolFont = (font: string | undefined) => /^(symbol|wingdings)/i.test(font ?? "");
const isPrivate = (text: string) => /[\uF000-\uF0FF]/.test(text);

/** Whether the label is drawn with replacement characters and must not use its own font. */
export const replacesSymbolFont = (level: NumberingLevel): boolean => isPrivate(level.text) || isSymbolFont(level.run?.font);

function bulletText(level: NumberingLevel): string {
  if (!replacesSymbolFont(level)) return level.text;
  const table = /^symbol/i.test(level.run?.font ?? "symbol") ? GLYPHS.symbol : GLYPHS.wingdings;
  return [...level.text].map((char) => {
    const code = char.codePointAt(0)!;
    return table[code >= 0xf000 ? code - 0xf000 : code] ?? (code >= 0xf000 ? "•" : char);
  }).join("");
}

export function labelText(levels: readonly NumberingLevel[], index: number, counters: readonly number[]): string {
  const level = levels[index];
  if (!level) return "";
  if (level.format === "bullet") return bulletText(level);
  if (level.format === "none" && !level.text.includes("%")) return level.text;
  return level.text.replace(/%([1-9])/g, (_match, digit: string) => {
    const at = Number(digit) - 1;
    const source = levels[at];
    if (!source || at > index) return "";
    const format = level.legal && source.format !== "none" ? "decimal" : source.format;
    return formatNumber(counters[at] ?? source.start, format);
  });
}
