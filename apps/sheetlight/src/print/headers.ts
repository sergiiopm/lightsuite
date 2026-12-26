/** The texts over and under a page, with the codes that Excel keeps in the file. */

export interface HeaderRun {
  readonly text: string;
  /** Null is the one of the workbook. */
  readonly font: string | null;
  /** Points; null is the usual size. */
  readonly size: number | null;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: 0 | 1 | 2;
  readonly strike: boolean;
  /** `#rrggbb` */
  readonly color: string | null;
  readonly raised: -1 | 0 | 1;
}

export interface HeaderValues {
  readonly page: number;
  readonly pages: number;
  readonly date: string;
  readonly time: string;
  readonly file: string;
  readonly folder: string;
  readonly sheet: string;
}

/** The lines at the left, in the middle and at the right. */
export type HeaderParts = Readonly<Record<"L" | "C" | "R", ReadonlyArray<ReadonlyArray<HeaderRun>>>>;

const PLAIN: Omit<HeaderRun, "text"> = { font: null, size: null, bold: false, italic: false, underline: 0, strike: false, color: null, raised: 0 };

export function readHeader(code: string, values: HeaderValues): HeaderParts {
  const parts: Record<"L" | "C" | "R", HeaderRun[][]> = { L: [], C: [], R: [] };
  let side: "L" | "C" | "R" = "C";
  let look = PLAIN;
  let pending = "";
  const flush = () => {
    if (!pending) return;
    const lines = parts[side];
    pending.split(/\r\n|\r|\n/).forEach((text, i) => {
      if (i > 0 || lines.length === 0) lines.push([]);
      if (text) lines[lines.length - 1].push({ ...look, text });
    });
    pending = "";
  };
  const change = (next: Partial<HeaderRun>) => {
    flush();
    look = { ...look, ...next };
  };
  for (let i = 0; i < code.length; i++) {
    if (code[i] !== "&" || i === code.length - 1) {
      pending += code[i];
      continue;
    }
    i++;
    const rest = code.slice(i);
    const letter = code[i].toUpperCase();
    if (letter === "&") pending += "&";
    else if (letter === "L" || letter === "C" || letter === "R") {
      flush();
      side = letter;
      look = PLAIN;
    } else if (letter === "P") {
      const more = /^.([+-]\d+)/.exec(rest);
      pending += String(values.page + (more ? Number(more[1]) : 0));
      i += more ? more[1].length : 0;
    } else if (letter === "N") pending += String(values.pages);
    else if (letter === "D") pending += values.date;
    else if (letter === "T") pending += values.time;
    else if (letter === "F") pending += values.file;
    else if (letter === "Z") pending += values.folder;
    else if (letter === "A") pending += values.sheet;
    else if (letter === "B") change({ bold: !look.bold });
    else if (letter === "I") change({ italic: !look.italic });
    else if (letter === "U") change({ underline: look.underline === 1 ? 0 : 1 });
    else if (letter === "E") change({ underline: look.underline === 2 ? 0 : 2 });
    else if (letter === "S") change({ strike: !look.strike });
    else if (letter === "X") change({ raised: look.raised === 1 ? 0 : 1 });
    else if (letter === "Y") change({ raised: look.raised === -1 ? 0 : -1 });
    else if (letter === "K") {
      const color = /^.([0-9a-f]{6})/i.exec(rest);
      const theme = /^.\d\d[+-]\d{3}/.exec(rest);
      if (color || theme) change({ color: color && !theme ? `#${color[1].toLowerCase()}` : null });
      i += theme ? 6 : color ? 6 : 0;
    } else if (letter === '"') {
      const end = code.indexOf('"', i + 1);
      if (end < 0) break;
      const [name, style = ""] = code.slice(i + 1, end).split(",");
      // "-" is the font of the workbook, and the styles are in the language of who wrote them.
      change({ font: name === "-" || !name ? null : name, bold: /bold|negrita|fett|gras|grassetto|negrito/i.test(style), italic: /ital|curs|kursiv|obli/i.test(style) });
      i = end;
    } else if (/\d/.test(letter)) {
      const size = /^\d+/.exec(rest)![0];
      change({ size: Number(size) || null });
      i += size.length - 1;
    }
    // What is left is a picture, a shadow or something that nobody knows: not printed.
  }
  flush();
  return parts;
}
