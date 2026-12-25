/** Reads the values of an .xlsx with what the browser already has. Nothing in the file is run or followed. */
const MAX_BYTES = 300_000_000;

export interface Sheet { name: string; rows: string[][] }
export interface Workbook { sheets: string[]; read(index: number): Promise<string[][]> }

async function openZip(bytes: Uint8Array): Promise<(name: string) => Promise<string | null>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("not a zip");
  const entries = new Map<string, { method: number; size: number; full: number; offset: number }>();
  let at = view.getUint32(end + 16, true);
  for (let count = view.getUint16(end + 10, true); count > 0 && view.getUint32(at, true) === 0x02014b50; count -= 1) {
    const nameLength = view.getUint16(at + 28, true);
    entries.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)), {
      method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), full: view.getUint32(at + 24, true), offset: view.getUint32(at + 42, true),
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const entry = entries.get(name.replace(/^\//, ""));
    if (!entry) return null;
    if (entry.full > MAX_BYTES) throw new Error("too large");
    const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
    const data = bytes.slice(start, start + entry.size);
    if (entry.method === 0) return new TextDecoder().decode(data);
    if (entry.method !== 8) throw new Error("compression");
    // The size in the index may lie, so what comes out is counted too.
    let total = 0;
    const decoder = new TextDecoder();
    let text = "";
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      total += value.length;
      if (total > MAX_BYTES) throw new Error("too large");
      text += decoder.decode(value, { stream: true });
    }
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) => text
  .replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex?: string, dec?: string, name?: string) =>
    name ? ENTITIES[name] ?? whole : String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(hex ?? dec!, hex ? 16 : 10))))
  .replace(/_x([\da-f]{4})_/gi, (_whole, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
const attributes = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, name, value]) => [name, decode(value)]));
const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`, "g"))]
  .map(([, attrs = "", inner = ""]) => ({ attrs: attributes(attrs), inner }));
/** Rich text comes in pieces; the phonetic guide is not part of it. */
const textOf = (xml: string) => tags(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map(({ inner }) => decode(inner)).join("");

const isDateFormat = (id: number, code: string | undefined) =>
  (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || Boolean(code && /[ymdhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "")) && !/general/i.test(code));

export function serialToText(serial: number, base1904: boolean, language: string): string {
  const days = base1904 ? serial + 1462 : serial;
  // Excel believes 1900 was a leap year.
  const date = new Date(Math.round((days - 25569 + (days < 60 ? 1 : 0)) * 86400) * 1000);
  const spanish = language.toLowerCase().startsWith("es");
  const pad = (value: number) => String(value).padStart(2, "0");
  const [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  const time = date.getUTCHours() || date.getUTCMinutes() ? `${date.getUTCHours()}:${pad(date.getUTCMinutes())}` : "";
  if (days < 1) return time || "0:00";
  return `${spanish ? `${pad(d)}/${pad(m)}/${y}` : `${m}/${d}/${y}`}${time && ` ${time}`}`;
}

export async function readXlsx(bytes: Uint8Array, language: string): Promise<Workbook> {
  const file = await openZip(bytes);
  const workbook = await file("xl/workbook.xml");
  if (!workbook) throw new Error("not a workbook");
  const relations = new Map(tags((await file("xl/_rels/workbook.xml.rels")) ?? "", "Relationship").map(({ attrs }) => [attrs.Id, attrs.Target]));
  const sheets = tags(workbook, "sheet").filter(({ attrs }) => attrs.state !== "hidden" && attrs.state !== "veryHidden").map(({ attrs }) => {
    const target = relations.get(attrs["r:id"] ?? Object.entries(attrs).find(([name]) => name.endsWith(":id"))?.[1] ?? "") ?? "";
    return { name: attrs.name, path: target.startsWith("/") ? target.slice(1) : `xl/${target}` };
  });
  const base1904 = /date1904="(1|true)"/.test(workbook);
  let common: Promise<{ strings: string[]; dates: boolean[] }> | null = null;
  const loadCommon = async () => {
    const strings = tags((await file("xl/sharedStrings.xml")) ?? "", "si").map(({ inner }) => textOf(inner));
    const styles = (await file("xl/styles.xml")) ?? "";
    const codes = new Map(tags(styles, "numFmt").map(({ attrs }) => [Number(attrs.numFmtId), attrs.formatCode]));
    const dates = tags(tags(styles, "cellXfs")[0]?.inner ?? "", "xf").map(({ attrs }) => isDateFormat(Number(attrs.numFmtId), codes.get(Number(attrs.numFmtId))));
    return { strings, dates };
  };
  return {
    sheets: sheets.map(({ name }) => name),
    async read(index) {
      const { strings, dates } = await (common ??= loadCommon());
      const xml = (await file(sheets[index].path)) ?? "";
      const rows: string[][] = [];
      for (const row of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
        const cells: string[] = [];
        let next = 0;
        for (const { attrs, inner } of tags(row[1] ?? "", "c")) {
          const letters = /^[A-Z]+/.exec(attrs.r ?? "")?.[0];
          const column = letters ? [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1 : next;
          if (column > 16383) continue;
          next = column + 1;
          const value = decode(tags(inner, "v")[0]?.inner ?? "");
          while (cells.length < column) cells.push("");
          cells[column] = attrs.t === "s" ? strings[Number(value)] ?? "" : attrs.t === "inlineStr" ? textOf(inner) : attrs.t === "e" ? ""
            : attrs.t === "b" ? (value === "1" ? "1" : "0") : attrs.t === "str" || attrs.t === "d" || !value ? value
            // Fifteen digits is what Excel keeps: 0.1 + 0.2 is 0.3 there.
            : dates[Number(attrs.s)] ? serialToText(Number(value), base1904, language) : String(Number(Number(value).toPrecision(15)));
        }
        if (cells.some((cell) => cell.trim())) rows.push(cells);
      }
      return rows;
    },
  };
}
