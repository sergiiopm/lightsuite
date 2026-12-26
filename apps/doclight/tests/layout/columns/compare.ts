/** Documents with floating objects in columns: where Doclight puts each line and object, against Word (see make.py). */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DocumentParts, NodeJson } from "@/model/document";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Page, baseline and left in points, first word. */
export type Line = [page: number, y: number, x: number, word: string];
export type Place = [object: number, page: number, left: number, top: number, right: number, bottom: number];
export interface Pages { pages: number; lines: Line[]; objects: Place[] }
export interface ColumnsFile { name: string; reference: Pages & { starts: number[] }; read(): Model }

type Model = { body: NodeJson; parts: DocumentParts };

/** `convert` is `readDocx` of corpus.ts. */
export function columnsFiles(convert: (source: string) => Model, prefixes: readonly string[] = [], folder = here): ColumnsFile[] {
  return readdirSync(path.join(folder, "files")).map((file) => file.replace(/\.docx$/, ""))
    .filter((name) => !prefixes.length || prefixes.some((prefix) => name.startsWith(prefix)))
    .map((name) => ({
      name,
      reference: JSON.parse(readFileSync(path.join(folder, "reference", `${name}.json`), "utf8")),
      read: () => convert(path.join(folder, "files", `${name}.docx`)),
    }));
}

/** Runs in the page of the harness. */
export async function readPages([body, parts]: readonly [NodeJson, DocumentParts]): Promise<Pages & { drift: number }> {
  await harness.open(body, parts);
  const { view, layout } = harness;
  layout.flush();
  const count = layout.info.pageCount;
  const tops = Array.from({ length: count }, (_, index) => layout.pageInfo(index + 1)!.top);
  const root = view.dom.getBoundingClientRect();
  const origin = root.top - Number.parseFloat(getComputedStyle(view.dom).marginTop || "0");
  const sheet = document.querySelector(".dl-sheet")!.getBoundingClientRect();
  const round = (value: number) => Math.round(value * 75) / 100;
  const place = (y: number) => {
    const page = Math.max(0, tops.findLastIndex((top) => top <= y - origin + 0.5));
    return { page: page + 1, y: y - origin - tops[page] };
  };
  const lines: Line[] = [];
  const range = document.createRange();
  for (const block of view.dom.querySelectorAll("p")) {
    if (block.closest("td,.dl-anchored")) continue;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let last: { y: number; right: number } | null = null;
    let word: Line | null = null;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.parentElement!.closest(".dl-anchored")) continue;
      for (let index = 0; index < node.length; index += 1) {
        if (!node.data[index].trim()) {
          word = null;
          continue;
        }
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getBoundingClientRect();
        // The ascent and the descent of Arial.
        const base = rect.top + (rect.height * 1854) / (1854 + 434);
        if (!word) {
          const at = place(base);
          word = [at.page, round(at.y), round(rect.left - sheet.left), ""];
          if (!last || Math.abs(base - last.y) > 2.7 || rect.left - last.right > 40 || rect.left < last.right - 1.4) lines.push(word);
        }
        word[3] += node.data[index];
        last = { y: base, right: rect.right };
      }
    }
  }
  const objects = [...view.dom.querySelectorAll<HTMLElement>(".dl-anchored,.dl-table")].map((element, index): Place => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    const at = place(top);
    return [index, at.page, round(left - sheet.left), round(at.y), round(right - sheet.left), round(at.y + bottom - top)];
  });
  return { pages: count, lines, objects, drift: layout.audit().worst };
}

export interface Score { lines: number; same: number; placed: number; objects: number; right: number; wrong: string[] }

const NEAR = 1.5;

/** `same` lines start at the same word; `placed` ones are also in the same page and column, at the same height. */
export function compare(reference: ColumnsFile["reference"], got: Pages): Score {
  const column = (x: number) => Math.max(0, reference.starts.findLastIndex((start) => start <= x + 1));
  const mine = new Map(got.lines.map((line) => [line[3], line]));
  const score: Score = { lines: reference.lines.length, same: 0, placed: 0, objects: reference.objects.length, right: 0, wrong: [] };
  if (got.pages !== reference.pages) score.wrong.push(`${got.pages} pages for ${reference.pages}`);
  const show = ([page, y, x]: Line) => `page ${page}, column ${column(x) + 1}, x ${x}, y ${y}`;
  for (const line of reference.lines) {
    const own = mine.get(line[3]);
    if (!own) {
      score.wrong.push(`no line starts at "${line[3]}" (${show(line)})`);
      continue;
    }
    score.same += 1;
    if (own[0] === line[0] && column(own[2]) === column(line[2]) && Math.abs(own[1] - line[1]) <= NEAR && Math.abs(own[2] - line[2]) <= NEAR) score.placed += 1;
    else score.wrong.push(`"${line[3]}" in ${show(own)}, and in Word ${show(line)}`);
  }
  for (const place of reference.objects) {
    const own = got.objects[place[0]];
    if (own && own.every((value, index) => Math.abs(value - place[index]) <= (index < 2 ? 0 : NEAR))) score.right += 1;
    else score.wrong.push(`object ${place[0] + 1} at ${own?.slice(1).join(" ")}, and in Word ${place.slice(1).join(" ")}`);
  }
  return score;
}
