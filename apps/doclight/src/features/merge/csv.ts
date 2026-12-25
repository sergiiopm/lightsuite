/** Reads CSV as other programs write it: any usual delimiter, quotes, and files that are not UTF-8. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Excel in Windows still saves CSV with the old code page.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const DELIMITERS = [";", ",", "\t", "|"];
/** The one that appears the most outside quotes in the first lines, with the same count in each. */
export function findDelimiter(text: string): string {
  const declared = /^\uFEFF?sep=(.)\r?\n/i.exec(text)?.[1];
  if (declared) return declared;
  let best = { delimiter: ",", score: 0 };
  for (const delimiter of DELIMITERS) {
    const rows = parseWith(text.slice(0, 20_000), delimiter).slice(0, 10);
    const widths = rows.map((row) => row.length);
    const first = widths[0] ?? 1;
    if (first < 2) continue;
    const score = first * (widths.filter((width) => width === first).length / widths.length) ** 2;
    if (score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
}

function parseWith(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const endRow = () => {
    row.push(cell);
    if (row.length > 1 || row[0].trim()) rows.push(row);
    row = [];
    cell = "";
  };
  for (; at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"' && !cell.trim()) {
      quoted = true;
      cell = "";
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      endRow();
    } else cell += char;
  }
  if (cell || row.length) endRow();
  return rows;
}
export function parseCsv(text: string): string[][] {
  return parseWith(text.replace(/^\uFEFF?sep=.\r?\n/i, ""), findDelimiter(text));
}
