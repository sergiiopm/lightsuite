/**
 * Numbers of footnotes and endnotes, by the rules measured in Word 365:
 *
 * - The numbering of a section is its own. What the settings say about it is ignored.
 * - Without a restart, a note takes the start of its section plus all the numbered notes
 *   before it in the document, also those of sections that count apart.
 * - A restart in each page always begins at one, and sections that share a page go on.
 * - Notes with a mark of their own take no number.
 */
import type { Section } from "@/model/document";
import { formatPageNumber } from "./geometry";
import type { NoteKind } from "./types";

export interface NoteRef {
  id: string;
  kind: NoteKind;
  section: number;
  custom: string | null;
}

export interface NumberedNotes {
  /** Mark of every reference, in order. */
  labels: string[];
  /** What the editor draws by itself: one count for the whole document. */
  plain: string[];
  /** Some number depends on the page. */
  byPage: boolean;
}

const SYMBOLS = ["*", "†", "‡", "§"];

export function formatNote(value: number, format: string): string {
  if (format === "none") return "";
  if (format === "chicago") return value < 1 ? String(value) : SYMBOLS[(value - 1) % 4].repeat(Math.ceil(value / 4));
  return formatPageNumber(value, format);
}

const FORMATS: Record<NoteKind, string> = { footnote: "decimal", endnote: "lowerRoman" };

/** `pageOf` gives the page of a footnote, once there are pages. */
export function numberNotes(refs: readonly NoteRef[], sections: readonly Section[], pageOf?: (id: string) => number | undefined): NumberedNotes {
  const labels: string[] = [];
  const plain: string[] = [];
  let byPage = false;
  const total = { footnote: 0, endnote: 0 };
  const inside = { footnote: { section: -1, count: 0 }, endnote: { section: -1, count: 0 } };
  const inPage = { page: -1, count: 0 };
  for (const { id, kind, section, custom } of refs) {
    if (custom !== null) {
      labels.push(custom);
      plain.push(custom);
      continue;
    }
    const own = sections[section]?.[kind === "footnote" ? "footnotes" : "endnotes"];
    const start = own?.start ?? 1;
    if (inside[kind].section !== section) inside[kind] = { section, count: 0 };
    let value = start + total[kind];
    if (own?.restart === "eachSect") value = start + inside[kind].count;
    if (kind === "footnote") {
      const page = pageOf?.(id) ?? inPage.page;
      if (page !== inPage.page) Object.assign(inPage, { page, count: 0 });
      inPage.count += 1;
      if (own?.restart === "eachPage") {
        byPage = true;
        value = inPage.count;
      }
    }
    total[kind] += 1;
    inside[kind].count += 1;
    labels.push(formatNote(value, own?.format ?? FORMATS[kind]));
    plain.push(formatPageNumber(total[kind], FORMATS[kind]));
  }
  return { labels, plain, byPage };
}

/** Footnotes right under the text and not at the foot of the page. Word only looks at the section, and the model keeps it in `raw`. */
export const beneathText = (section: Section | undefined): boolean =>
  /<w:footnotePr\b(?:(?!<\/w:footnotePr>|<w:endnotePr)[\s\S])*<w:pos\b[^>]*"beneathText"/.test(section?.raw ?? "");

const leavesNotes = (section: Section): boolean => /<w:noEndnote\b(?![^>]*"(?:0|false|off)")/.test(section.raw ?? "");

/** Endnotes that go after each section. A section can leave its own to the next one, and the last one takes the rest. */
export function endnotesBySection(refs: readonly NoteRef[], sections: readonly Section[], atSections: boolean): string[][] {
  const lists: string[][] = sections.map(() => []);
  const last = sections.length - 1;
  for (const { id, kind, section } of refs) {
    if (kind !== "endnote") continue;
    let at = atSections ? Math.min(section, last) : last;
    while (at < last && leavesNotes(sections[at])) at += 1;
    lists[at]?.push(id);
  }
  return lists;
}
