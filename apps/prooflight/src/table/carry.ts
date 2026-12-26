/** What is being carried to the table: pages, another open document or files of the PC. */
import { flushSync } from "react-dom";
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { createStore } from "@/app/store";
import { backend, describeError, type Opened } from "~/app/backend";
import { openPaths, showNew, unlocked } from "~/app/files";
import { plainName, type Paper } from "~/app/paper";
import { activePaper, getPaper } from "~/app/session";
import { numbersOf, pagesOf, placed, spoken } from "./sheets";

export type Load =
  | { kind: "sheets"; sheets: number[] }
  | { kind: "tab"; key: string }
  | { kind: "files"; paths?: string[] };
export interface Carry {
  load: Load;
  paper: Paper;
  /** The gap where it goes. Null away from the sheets. */
  to: number | null;
  /** Over the place for a PDF of its own. */
  tray: boolean;
  /** One stepped back only for this. */
  back: boolean;
  /** Without dragging: the place is chosen with the arrows or the pointer. */
  hands: boolean;
  copy: boolean;
  x: number;
}
export const carrying = createStore<Carry | null>(null);
/** The sheets on the screen, to know the gap under a point. */
export interface Ground { gap(x: number, y: number): { to: number | null; tray: boolean }; reveal(to: number): void }
let ground: Ground | null = null;
export const setGround = (next: Ground | null): void => { ground = next; };

export function begin(paper: Paper, load: Load, hands = false): void {
  const back = !paper.far;
  paper.far = true;
  // What is carried is about to ask where the sheets are.
  flushSync(() => {
    carrying.set({ load, paper, to: null, tray: false, back, hands, copy: false, x: 0 });
    paper.pulse();
  });
  if (hands) toGap(paper.sheets.length);
}
export function over(x: number, y: number, copy = false): void {
  const now = carrying.get();
  if (!now) return;
  const { to, tray } = ground?.gap(x, y) ?? { to: null, tray: false };
  if (now.to !== to || now.tray !== tray || now.copy !== copy || now.x !== x) carrying.set({ ...now, to, tray, copy, x });
}
export function toGap(to: number): void {
  const now = carrying.get();
  if (!now) return;
  const next = Math.max(0, Math.min(now.paper.sheets.length, to));
  carrying.set({ ...now, to: next, tray: false, x: 0 });
  ground?.reveal(next);
}
function end(): Carry | null {
  const now = carrying.get();
  if (!now) return null;
  carrying.set(null);
  return now;
}
export function cancel(): void {
  const now = end();
  if (!now) return;
  if (now.back) now.paper.far = false;
  now.paper.pulse();
  requestAnimationFrame(() => now.paper.focus());
}
export async function drop(): Promise<void> {
  const now = carrying.get();
  if (!now) return;
  const { load, paper, to, tray, copy } = now;
  if (to === null && !tray) return cancel();
  end();
  // The new pages are seen on the table, in their place.
  paper.pulse();
  if (tray) {
    if (now.back) { paper.far = false; paper.pulse(); }
    if (load.kind === "sheets") return takeOut(paper, load.sheets);
    if (load.kind === "files") return openPaths(load.paths ?? []);
    return;
  }
  if (load.kind === "sheets") await (copy ? paper.edit({ do: "copy", sheets: load.sheets, to: to! }) : move(paper, load.sheets, to!));
  else if (load.kind === "tab") await joinOpen(paper, load.key, to!);
  else await joinFiles(paper, load.paths ?? [], to!);
  paper.focus();
}

/** Nothing happens when they stay where they were, so there is nothing to undo. */
export async function move(paper: Paper, sheets: readonly number[], to: number): Promise<boolean> {
  const moved = new Set(sheets);
  const order = paper.sheets.map(({ id }) => id);
  const next = [...order.slice(0, to).filter((id) => !moved.has(id)), ...order.filter((id) => moved.has(id)), ...order.slice(to).filter((id) => !moved.has(id))];
  if (next.every((id, index) => id === order[index])) return false;
  return paper.edit({ do: "move", sheets: [...sheets], to });
}

const undo = (paper: Paper) => ({ label: t("app.undo"), run: () => void paper.travel("undo") });
function joined(paper: Paper, name: string, to: number, before: number): void {
  notify({ document: paper.key, tag: "joined", text: t("table.joined", { name, place: placed(to, before), total: pagesOf(paper.sheets.length) }), actions: [undo(paper)] });
}
async function insert(paper: Paper, source: number, to: number): Promise<boolean> {
  const before = new Set(paper.sheets.map(({ id }) => id));
  if (!(await paper.edit({ do: "insert", source, to }))) return false;
  // They are left chosen, so that one sees what has come in.
  paper.chosen = paper.sheets.filter(({ id }) => !before.has(id)).map(({ id }) => id);
  paper.pulse();
  return true;
}
const say = (paper: Paper, name: string) => (error: unknown) => {
  notify({ tone: "error", document: paper.key, tag: "joined", text: t("table.notJoined", { name, reason: describeError(error) }) });
};
export async function joinOpen(paper: Paper, key: string, to: number): Promise<void> {
  const other = getPaper(key);
  if (!other || other === paper) return;
  const count = paper.sheets.length;
  try {
    await other.settled();
    const source = await paper.add(() => backend.addOpen(paper.id, other.id));
    if (await insert(paper, source, to)) joined(paper, other.view.title, to, count);
  } catch (error) {
    say(paper, other.view.title)(error);
  }
}
/** One behind another, in the order given. */
export async function joinFiles(paper: Paper, paths: readonly string[], to: number): Promise<void> {
  let place = to;
  for (const path of paths) {
    const name = plainName(path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1));
    const count = paper.sheets.length;
    try {
      const source = await unlocked(name, (password) => paper.add(() => backend.addFile(paper.id, path, password)));
      if (source === null || !(await insert(paper, source, place))) continue;
      joined(paper, name, place, count);
      place += paper.sheets.length - count;
    } catch (error) {
      say(paper, name)(error);
    }
  }
}
/** Some pages as a document of their own. They stay here until the person takes them away. */
export async function takeOut(paper: Paper, sheets: readonly number[]): Promise<void> {
  const numbers = numbersOf(paper, sheets);
  const name = t("table.outName", { name: paper.view.title, list: numbers.length > 6 ? `${numbers[0]}-${numbers.at(-1)}` : numbers.join(", ") });
  let file: Opened;
  try {
    await paper.settled();
    file = await backend.takeOut(paper.id, numbers.map((number) => paper.sheets[number - 1].id), name);
  } catch (error) {
    return void notify({ tone: "error", document: paper.key, tag: "out", text: t("files.editFailed", { reason: describeError(error) }) });
  }
  const next = showNew(file);
  next.far = false;
  notify({
    document: next.key, tag: "out", lasting: true, text: t("table.out", { these: spoken(numbers), name: paper.view.title }),
    actions: numbers.length < paper.sheets.length ? [{ label: t("table.removeThere", { name: paper.view.title }), run: () => void paper.edit({ do: "remove", sheets: numbers.map((number) => paper.sheets[number - 1].id) }).then((done) => {
      if (done) notify({ document: next.key, tag: "out", text: t("table.removedThere", { name: paper.view.title }) });
    }) }] : [],
  });
}

/** Files that come from outside the window. Between two pages they are joined, and in the tray they are opened. */
export const drops = {
  over(x: number, y: number): void {
    const paper = activePaper();
    if (!paper || !paper.may.pages || paper.mode !== "read" || document.querySelector("dialog[open]")) return;
    if (carrying.get()?.load.kind !== "files") begin(paper, { kind: "files" });
    over(x, y);
  },
  leave(): void { if (carrying.get()?.load.kind === "files") cancel(); },
  /** Whether the table takes them. */
  drop(paths: string[]): boolean {
    const now = carrying.get();
    if (now?.load.kind !== "files") return false;
    carrying.set({ ...now, load: { kind: "files", paths }, tray: now.to === null });
    void drop();
    return true;
  },
};
