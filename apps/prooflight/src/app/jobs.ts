/** Long work on a paper, such as going over all its pages. One can go on reading meanwhile. The line in the status bar comes from here. */
import { createStore } from "@/app/store";
import type { MessageKey } from "@/app/i18n";
import { BackendError, backend, newSteps, type Steps } from "./backend";
import type { Paper } from "./paper";

/** `document`: the key of its paper. `what`: what it is doing, as "Recognising the text", which its page follows. */
export interface Job { number: number; document: string; id: string; what: MessageKey; done: number; total: number; stopping: boolean }
export const jobs = createStore<readonly Job[]>([]);
export const jobOf = (paper: Paper): Job | undefined => jobs.get().find(({ document }) => document === paper.key);

let last = 0;
/**
 * Does it, with the number and the channel that its command wants. Null when it was stopped and nothing is left of it, also because the
 * paper was closed. Work that gives what was ready answers as always. Any other fault is for whoever asked.
 */
export async function long<T>(paper: Paper, what: MessageKey, ask: (job: number, steps: Steps) => Promise<T>): Promise<T | null> {
  if (jobOf(paper)) throw new BackendError("busy");
  const number = ++last;
  const change = (patch: Partial<Job>) => jobs.set((list) => list.map((job) => (job.number === number ? { ...job, ...patch } : job)));
  jobs.set((list) => [...list, { number, document: paper.key, id: paper.id, what, done: 0, total: 0, stopping: false }]);
  paper.pulse();
  try {
    return await ask(number, newSteps(({ done, total, reading }) => change({ done, total, what: reading ? "scan.doing" : what })));
  } catch (error) {
    if (error instanceof BackendError && (error.code === "stopped" || error.code === "closed")) return null;
    throw error;
  } finally {
    jobs.set((list) => list.filter((job) => job.number !== number));
    paper.pulse();
  }
}
export function stopJob({ number, id }: Job): void {
  jobs.set((list) => list.map((job) => (job.number === number ? { ...job, stopping: true } : job)));
  void backend.stopJob(id, number).catch(() => undefined);
}
