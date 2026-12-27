/** Looking for words in every page. The engine goes over them a few at a time, so the first ones are seen at once. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { backend, BackendError, describeError } from "~/app/backend";
import type { Found } from "~/app/model";
import type { Hit, Paper } from "~/app/paper";
import { activePaper } from "~/app/session";
import { selectedText } from "~/read/reader";

export const MOST = 2000;
export const LEAST = 2;
/** Each paper has one search going, and only the last one counts. */
const turns = new WeakMap<Paper, number>();
const sheetsWith = (paper: Paper, source: number, page: number) => paper.sheets.flatMap((sheet, index) => (sheet.source === source && sheet.page === page ? [{ sheet, index }] : []));

function hitsOf(paper: Paper, source: number, found: Found[]): Hit[] {
  return found.flatMap((item) => sheetsWith(paper, source, item.page).map(({ sheet, index }) => {
    const top = Math.max(...item.rects.map((rect) => rect[3]));
    return { sheet: sheet.id, at: index + (sheet.turn || !item.rects.length ? 0 : Math.min(0.99, Math.max(0, 1 - top / sheet.h))), found: item };
  }));
}
const inPlace = (paper: Paper) => (a: Hit, b: Hit) => paper.indexOf(a.sheet) - paper.indexOf(b.sheet) || a.found.from - b.found.from;

/** `again`: the pages changed, so one stays where one was. */
export async function search(paper: Paper, words: string, again = false): Promise<void> {
  const turn = (turns.get(paper) ?? 0) + 1;
  turns.set(paper, turn);
  const from = again ? paper.find?.hits[paper.find.at] : undefined;
  const start = paper.stage ? paper.now : 0;
  const enough = words.trim().length >= LEAST;
  paper.find = { words, hits: again ? paper.find?.hits ?? [] : [], at: again ? paper.find?.at ?? 0 : 0, busy: enough, more: false };
  paper.pulse();
  if (!enough) {
    paper.find = { ...paper.find, hits: [] };
    return paper.pulse();
  }
  let hits: Hit[] = [];
  let shown = again;
  const put = (busy: boolean, more = false) => {
    const near = from ? hits.findIndex(({ sheet, found }) => sheet === from.sheet && found.from === from.found.from) : hits.findIndex(({ at }) => at >= start);
    const kept = shown && !again ? hits.indexOf(paper.find!.hits[paper.find!.at]) : near;
    paper.find = { words, hits, at: Math.max(0, kept), busy, more };
    paper.pulse();
    if (!shown && hits.length && (near >= 0 || !busy)) {
      shown = true;
      show(paper);
    }
  };
  try {
    // From the page that is being read to the end, and then what is before it.
    const first = paper.sheets[start];
    const sources = [...new Set(paper.sheets.map(({ source }) => source))];
    const rounds = sources.length === 1 ? [{ source: first.source, page: first.page, until: Infinity }, { source: first.source, page: 0, until: first.page }]
      : sources.map((source) => ({ source, page: 0, until: Infinity }));
    for (const { source, page, until } of rounds) {
      for (let next: number | null = page; next !== null && next < until;) {
        const { hits: found, next: after }: { hits: Found[]; next: number | null } = await backend.search(paper.id, source, words, next);
        if (turns.get(paper) !== turn || !paper.find) return;
        hits = [...hits, ...hitsOf(paper, source, found.filter((item) => item.page < until))].sort(inPlace(paper));
        if (hits.length >= MOST) {
          hits = hits.slice(0, MOST);
          return put(false, true);
        }
        next = after;
        if (found.length) put(true);
      }
    }
    put(false);
  } catch (error) {
    if (turns.get(paper) !== turn || (error instanceof BackendError && error.code === "closed")) return;
    put(false);
    notify({ tone: "error", document: paper.key, tag: "find", text: describeError(error) });
  }
}
/** Brings the present one to where it can be read, unless it already is. */
export function show(paper: Paper, always = false): void {
  const hit = paper.find?.hits[paper.find.at];
  if (!hit || !paper.stage) return;
  const index = paper.indexOf(hit.sheet);
  if (index >= 0 && (always || !paper.stage.sees(hit.at))) paper.stage.goTo(hit.at, 0.38);
}
export function choose(paper: Paper, at: number): void {
  if (!paper.find?.hits[at]) return;
  paper.find = { ...paper.find, at };
  paper.pulse();
  show(paper);
}
export function step(paper: Paper, by: 1 | -1): void {
  const { hits, at } = paper.find ?? { hits: [], at: 0 };
  if (hits.length) choose(paper, (at + by + hits.length) % hits.length);
}
export function close(paper: Paper): void {
  turns.set(paper, (turns.get(paper) ?? 0) + 1);
  paper.find = null;
  paper.pulse();
  paper.focus();
}
/** With a few words selected, those are what is looked for. */
export async function open(paper: Paper): Promise<void> {
  const { range } = paper;
  const words = range && range.from.sheet === range.to.sheet ? (await selectedText(paper)).trim().replace(/\s+/g, " ").slice(0, 60) : "";
  paper.range = null;
  if (words || !paper.find) await Promise.race([search(paper, words || paper.find?.words || ""), Promise.resolve()]);
  else paper.pulse();
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLInputElement>(".find-field");
    field?.focus();
    field?.select();
  });
}
/** The pages went to other places, or are others. */
export function follow(paper: Paper): void {
  if (paper.find && activePaper() === paper) void search(paper, paper.find.words, true);
}
/** What to say when nothing was found. */
export function emptySay(paper: Paper): string {
  const { find } = paper;
  if (!find || find.words.trim().length < LEAST) return t("find.two");
  if (find.busy) return t("find.looking");
  const nothing = t("find.nothing", { words: find.words.trim() });
  return offPicture(paper) ? `${nothing} ${t("find.scanned")}` : nothing;
}
/** Nothing was found, and the page that is read has no text at all. */
export function offPicture(paper: Paper): boolean {
  const { find } = paper;
  const facts = find && !find.busy && !find.hits.length && find.words.trim().length >= LEAST ? paper.facts(paper.current) : undefined;
  return facts !== undefined && !facts.text.trim();
}
