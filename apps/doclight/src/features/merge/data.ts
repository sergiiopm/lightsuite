/** The recipients, and the text of a merge field for one of them. */
import { formatDate } from "../insert/dates";
import { parseField } from "../insert/fields";
import { decodeText, parseCsv } from "./csv";

export interface DataSet { columns: string[]; records: string[][] }
export function toDataSet(rows: string[][], columnName: (index: number) => string): DataSet {
  const [head = [], ...body] = rows;
  const width = Math.max(head.length, ...body.slice(0, 200).map((row) => row.length));
  const seen = new Set<string>();
  const columns = Array.from({ length: width }, (_, index) => {
    const base = head[index]?.trim() || columnName(index + 1);
    let name = base;
    for (let count = 2; seen.has(keyOf(name)); count += 1) name = `${base} ${count}`;
    seen.add(keyOf(name));
    return name;
  });
  return { columns, records: body };
}

export interface Source { name: string; sheets: string[]; read(sheet: number): Promise<string[][]> }
export async function openSource(file: File, language: string): Promise<Source> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { readXlsx } = await import("./xlsx");
    const book = await readXlsx(bytes, language);
    return { name: file.name, sheets: book.sheets, read: (sheet) => book.read(sheet) };
  }
  // The old binary Excel.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error("xls");
  const rows = parseCsv(decodeText(bytes));
  return { name: file.name, sheets: [], read: async () => rows };
}

/** Word writes "First name" as "First_name", and does not care about capitals. */
export const keyOf = (name: string): string => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_");
export type Lookup = (field: string) => string | null;
export function lookup(data: DataSet, record: readonly string[], mapping: Readonly<Record<string, string>> = {}): Lookup {
  const index = new Map(data.columns.map((name, at) => [keyOf(name), at]));
  const mapped = new Map(Object.entries(mapping).map(([field, column]) => [keyOf(field), keyOf(column)]));
  return (field) => {
    const key = keyOf(field);
    const at = index.get(mapped.get(key) ?? key);
    return at === undefined ? null : (record[at] ?? "").trim();
  };
}

export function parseDate(text: string, language: string): Date | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(text);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:\s+(\d{1,2}):(\d{2}))?/.exec(text);
  if (!iso && !local) return null;
  const monthFirst = /^en(-us|-ph|$)/i.test(language);
  const parts = iso ? iso.slice(1) : [local![3].length === 2 ? `20${local![3]}` : local![3], local![monthFirst ? 1 : 2], local![monthFirst ? 2 : 1], local![4], local![5]];
  const [y, m, d, hour = 0, minute = 0] = parts.map((part) => Number(part ?? 0));
  const date = new Date(y, m - 1, d, hour, minute);
  return date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}
export function parseAmount(text: string): number | null {
  const clean = text.replace(/[^\d.,-]/g, "");
  if (!/\d/.test(clean)) return null;
  const decimal = Math.max(clean.lastIndexOf(","), clean.lastIndexOf("."));
  const last = clean[decimal];
  // "1.234" may be either; three digits after a single mark are thousands only when a comma does the same work elsewhere.
  const many = decimal >= 0 && clean.split(last).length > 2;
  const plain = decimal < 0 || many ? clean.replace(/[.,]/g, "") : `${clean.slice(0, decimal).replace(/[.,]/g, "")}.${clean.slice(decimal + 1)}`;
  const value = Number(plain);
  return Number.isFinite(value) ? value : null;
}
/** The `\#` pictures: `#.##0,00 €` or `$#,##0.00;($#,##0.00)`. */
export function formatAmount(value: number, picture: string, language: string): string {
  const [positive, negative, zero] = picture.split(";");
  const chosen = value < 0 && negative !== undefined ? negative : value === 0 && zero !== undefined ? zero : positive;
  const mask = /[#0][#0.,\s]*[#0]|[#0]/.exec(chosen)?.[0];
  if (!mask) return chosen.replace(/'/g, "");
  const separator = Math.max(mask.lastIndexOf(","), mask.lastIndexOf("."));
  const marks = new Set(mask.replace(/[^.,]/g, ""));
  const tail = separator < 0 ? "" : mask.slice(separator + 1);
  // With a single kind of mark followed by three digits, it is the one of thousands.
  const hasDecimals = separator >= 0 && (marks.size > 1 || tail.length !== 3);
  const digits = hasDecimals ? tail.length : 0;
  const text = new Intl.NumberFormat(language, {
    minimumFractionDigits: hasDecimals ? tail.replace(/#+$/, "").length : 0, maximumFractionDigits: digits, minimumIntegerDigits: Math.max(1, /0*$/.exec((hasDecimals ? mask.slice(0, separator) : mask).replace(/[^#0]/g, ""))![0].length),
    useGrouping: marks.size > (hasDecimals ? 1 : 0) ? "always" : false,
  } as Intl.NumberFormatOptions).format(negative !== undefined ? Math.abs(value) : value);
  return chosen.replace(mask, text).replace(/'/g, "");
}

export function mergeText(instr: string, find: Lookup, language: string): string | null {
  const { name, argument, switches } = parseField(instr);
  if (name !== "MERGEFIELD") return null;
  let value = find(argument);
  if (value === null) return null;
  if (!value) return "";
  const date = switches["@"] ? parseDate(value, language) : null;
  const amount = switches["#"] ? parseAmount(value) : null;
  if (date) value = formatDate(date, switches["@"], language);
  else if (amount !== null) value = formatAmount(amount, switches["#"], language);
  const words = (text: string, change: (word: string) => string) => text.replace(/\p{L}[\p{L}\p{M}'’]*/gu, change);
  const first = (word: string) => word[0].toLocaleUpperCase(language) + word.slice(1);
  switch (switches["*"]?.toLowerCase()) {
    case "upper": value = value.toLocaleUpperCase(language); break;
    case "lower": value = value.toLocaleLowerCase(language); break;
    case "caps": value = words(value, first); break;
    case "firstcap": value = first(value); break;
  }
  return `${switches.b ?? ""}${value}${switches.f ?? ""}`;
}

/** File names that Windows accepts, never the same twice. */
export function fileNames(pattern: string, finds: (index: number) => Lookup): (index: number) => string {
  const used = new Set<string>();
  const known = new Map<number, string>();
  return (index) => {
    let name = known.get(index);
    if (name) return name;
    const find = finds(index);
    const base = pattern.replace(/\{([^{}]+)\}/g, (_whole, field: string) => (field === "#" ? String(index + 1) : find(field) ?? ""))
      // eslint-disable-next-line no-control-regex
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 120) || String(index + 1);
    const safe = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? `${base}_` : base;
    name = safe;
    for (let count = 2; used.has(name.toLowerCase()); count += 1) name = `${safe} (${count})`;
    used.add(name.toLowerCase());
    known.set(index, name);
    return name;
  };
}
