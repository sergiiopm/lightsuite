/** Plain text into a script and back. An empty line starts a slide and "> " is a note. */
import type { ListKind, Run } from "~/app/model";

/** `picture` is the line of the picture that this one shows. */
export interface PlainLine { text: string; list: ListKind; level: number; runs?: Run[]; picture?: number }
/** Without a title of its own, its first line may be it. */
export interface PlainSlide { title?: Run[]; lines: PlainLine[]; notes: string }
/** `joins`: whether the first and the last line go on with the text around them. */
export interface Pasted { slides: PlainSlide[]; joins?: [boolean, boolean] }

export const BULLET = /^([\t ]*)(?:[-*•·–]|\u2022)[\t ]+/;
export const NUMBER = /^([\t ]*)\d{1,3}[.)][\t ]+/;
/** Two spaces or a tab for each level. */
const depth = (space: string) => Math.min(4, Math.floor(space.replace(/\t/g, "  ").length / 2));

export function parseLine(source: string): PlainLine {
  for (const [list, pattern] of [["bullet", BULLET], ["number", NUMBER]] as const) {
    const found = pattern.exec(source);
    if (found) return { text: source.slice(found[0].length).trimEnd(), list, level: depth(found[1]) };
  }
  // Cells stay apart, also when the first one is empty.
  return { text: source.trim().includes("\t") ? source.replace(/^ +/, "").trimEnd() : source.trim(), list: "none", level: 0 };
}

/** Slides without anything are left out. */
export function parseText(text: string): PlainSlide[] {
  const slides: PlainSlide[] = [];
  let current: PlainSlide | null = null;
  // Control characters have no place in the file.
  // eslint-disable-next-line no-control-regex
  for (const source of text.replace(/[\u0000-\u0008\u000e-\u001f]/g, "").split(/\r\n|[\r\n\v\f]/)) {
    if (!source.trim()) {
      current = null;
      continue;
    }
    if (!current) slides.push(current = { lines: [], notes: "" });
    const note = /^\s*>\s?(.*)$/.exec(source);
    if (note) current.notes += `${current.notes ? "\n" : ""}${note[1].trimEnd()}`;
    else {
      const line = parseLine(source);
      if (line.text) current.lines.push(line);
    }
  }
  return slides;
}

const flat = (runs: readonly Run[]) => runs.map(({ text }) => text).join("").replace(/\v/g, " ");
export interface TextSlide { title: Run[]; lines: { runs: Run[]; list: ListKind; level: number }[]; notes: string }
export function toText(slides: readonly TextSlide[]): string {
  return slides.map(({ title, lines, notes }) => {
    let number = 0;
    const rows = lines.map(({ runs, list, level }) => {
      number = list === "number" ? number + 1 : 0;
      return `${"  ".repeat(level)}${list === "bullet" ? "- " : list === "number" ? `${number}. ` : ""}${flat(runs)}`;
    });
    return [...(title.length ? [flat(title)] : []), ...rows, ...(notes ? notes.split("\n").map((text) => `> ${text}`) : [])].join("\n");
  }).filter(Boolean).join("\n\n");
}
