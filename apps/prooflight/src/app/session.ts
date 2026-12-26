/** The open papers and their tabs. */
import { useCallback, useRef, useSyncExternalStore } from "react";
import { createStore, sameShape } from "@/app/store";
import { backend, type Opened } from "./backend";
import { Paper, type PaperView } from "./paper";

export const papers = createStore<{ list: PaperView[]; active: string | null }>({ list: [], active: null });
const open = new Map<string, Paper>();
/** Grows with each change of the active paper: its pages, its selection or what is being done. */
const pulse = createStore(0);
export const onPulse = (listener: () => void): (() => void) => pulse.subscribe(listener);
/** Grows with each edit of any paper, for the recovery copies. */
export const edited = createStore<{ key: string } | null>(null);

export const getPaper = (key: string | null | undefined): Paper | undefined => (key ? open.get(key) : undefined);
export const activePaper = (): Paper | undefined => getPaper(papers.get().active);
export const allPapers = (): Paper[] => papers.get().list.map((view) => open.get(view.key)!);

let nextKey = 1;
export function addPaper(file: Opened, title: string, replace?: string): Paper {
  const paper = new Paper(`paper-${nextKey++}`, file, title, {
    pulse: () => { if (papers.get().active === paper.key) pulse.set((value) => value + 1); },
    view: () => papers.set((value) => ({ ...value, list: value.list.map((view) => (view.key === paper.key ? paper.view : view)) })),
    edited: () => edited.set({ key: paper.key }),
  });
  open.set(paper.key, paper);
  papers.set(({ list, active }) => {
    const next = [...list];
    const at = replace ? next.findIndex((view) => view.key === replace) : -1;
    if (at >= 0) next.splice(at, 1, paper.view);
    else next.splice(next.findIndex((view) => view.key === active) + 1 || next.length, 0, paper.view);
    return { list: next, active: paper.key };
  });
  if (replace) dispose(replace);
  return paper;
}
function dispose(key: string): void {
  const paper = open.get(key);
  if (!paper) return;
  open.delete(key);
  paper.destroy();
  void backend.close(paper.id).catch(() => undefined);
}
export function activate(key: string, focus = true): void {
  if (!open.has(key)) return;
  if (papers.get().active !== key) papers.set((value) => ({ ...value, active: key }));
  if (focus) requestAnimationFrame(() => activePaper()?.focus());
}
/** Without asking. See `closePaper` in files.ts for the one that does. */
export function removePaper(key: string): void {
  papers.set(({ list, active }) => {
    const at = list.findIndex((view) => view.key === key);
    const next = list.filter((view) => view.key !== key);
    return { list: next, active: active === key ? (next[Math.min(at, next.length - 1)]?.key ?? null) : active };
  });
  dispose(key);
}
export function movePaper(key: string, to: number): void {
  papers.set((value) => {
    const list = value.list.filter((view) => view.key !== key);
    list.splice(to, 0, value.list.find((view) => view.key === key)!);
    return { ...value, list };
  });
}

/** Something of the active paper. The component renders only when the result differs. */
export function usePaper<T>(select: (paper: Paper) => T, fallback: T): T {
  const last = useRef<{ value: T } | null>(null);
  const seen = useRef<unknown[]>([]);
  const subscribe = useCallback((listener: () => void) => {
    const stop = [pulse.subscribe(listener), papers.subscribe(listener)];
    return () => stop.forEach((end) => end());
  }, []);
  return useSyncExternalStore(subscribe, () => {
    const paper = activePaper();
    const stamp = [pulse.get(), papers.get(), paper, select];
    if (last.current && stamp.every((item, index) => item === seen.current[index])) return last.current.value;
    seen.current = stamp;
    const value = paper ? select(paper) : fallback;
    if (!last.current || !sameShape(last.current.value, value)) last.current = { value };
    return last.current.value;
  });
}
