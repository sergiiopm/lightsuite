/** Reducing: the file is made with each size, and the page shows the original and the result side by side. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { createStore } from "@/app/store";
import { backend, describeError, type Proof } from "~/app/backend";
import { sizeOf, tellLost } from "~/app/lost";
import type { Size } from "~/app/model";
import type { Paper } from "~/app/paper";
import { onPulse } from "~/app/session";

export type Level = "light" | "medium" | "strong";
export const LEVELS: readonly Level[] = ["light", "medium", "strong"];
/** Less than this is not worth what it loses. */
const WORTH = 0.97;
export interface Shrinking {
  paper: Paper;
  revision: number;
  /** How the file would be without reducing it. */
  before: number | null;
  size: Size;
  proofs: Partial<Record<Level, Proof>>;
  /** The one that is seen. Null until it is made. */
  shown: Proof | null;
  busy: boolean;
  /** Where the curtain is, as a part of the page. */
  part: number;
  /** In MB, as it was typed. */
  under: string;
}
export const shrinking = createStore<Shrinking | null>(null);
const set = (patch: Partial<Shrinking>) => shrinking.set((now) => now && { ...now, ...patch });
export const isLevel = (size: Size): size is Level => typeof size === "string";
export const worth = (now: Shrinking): boolean => now.shown !== null && now.before !== null && now.shown.bytes < now.before * WORTH;

const fail = (paper: Paper) => (error: unknown) => {
  if (shrinking.get()?.paper !== paper) return;
  end(paper);
  notify({ tone: "error", document: paper.key, tag: "shrink", text: t("shrink.failed", { reason: describeError(error) }) });
};
export async function begin(paper: Paper): Promise<void> {
  const other = shrinking.get()?.paper;
  if (other && other !== paper) other.mode = "read";
  Object.assign(paper, { mode: "shrink", far: false, range: null, chosen: [], held: null, find: null });
  const size = paper.doc.size ?? "medium";
  await paper.settled();
  shrinking.set({ paper, revision: paper.doc.revision, before: null, size, proofs: {}, shown: null, busy: true, part: 0.5, under: isLevel(size) ? "" : String(size.under / 1e6) });
  paper.pulse();
  requestAnimationFrame(() => document.querySelector<HTMLElement>(".veil")?.focus({ preventScroll: true }));
  const here = () => shrinking.get()?.paper === paper;
  try {
    const { bytes } = await backend.prove(paper.id, null);
    if (!here()) return;
    set({ before: bytes });
    await choose(size);
    // The others too, so that one sees what each gives before choosing.
    for (const level of LEVELS) if (here()) await prove(paper, level);
  } catch (error) {
    fail(paper)(error);
  }
}
async function prove(paper: Paper, level: Level): Promise<Proof> {
  const known = shrinking.get()?.proofs[level];
  if (known) return known;
  const proof = await backend.prove(paper.id, level);
  const now = shrinking.get();
  if (now?.paper === paper) set({ proofs: { ...now.proofs, [level]: proof } });
  return proof;
}
let turn = 0;
export async function choose(size: Size): Promise<void> {
  const now = shrinking.get();
  if (!now) return;
  const { paper } = now;
  const own = ++turn;
  set({ size, busy: true });
  try {
    const shown = isLevel(size) ? await prove(paper, size) : await backend.prove(paper.id, size);
    if (own === turn && shrinking.get()?.paper === paper) {
      set({ shown, busy: false });
      paper.pulse();
    }
  } catch (error) {
    fail(paper)(error);
  }
}
let waiting = 0;
/** Megabytes as they are typed. */
export function under(text: string): void {
  set({ under: text });
  clearTimeout(waiting);
  const mega = Number(text.replace(",", "."));
  if (mega > 0) waiting = window.setTimeout(() => void choose({ under: Math.round(mega * 1e6) }), 500);
}
export function curtain(part: number): void {
  set({ part: Math.max(0, Math.min(1, part)) });
  shrinking.get()?.paper.pulse();
}
export function end(paper: Paper): void {
  clearTimeout(waiting);
  turn += 1;
  shrinking.set(null);
  paper.mode = "read";
  paper.pulse();
  requestAnimationFrame(() => paper.focus());
}
export async function apply(): Promise<void> {
  const now = shrinking.get();
  if (!now?.shown || now.busy || !worth(now)) return;
  const { paper, size, before, shown } = now;
  end(paper);
  if (!(await paper.edit({ do: "size", size }))) return;
  const lost = tellLost(shown.lost).map(({ text }) => text);
  notify({
    document: paper.key, tag: "shrink", text: [t("shrink.done", { before: sizeOf(before!), after: sizeOf(shown.bytes) }), ...lost].join(" "),
    actions: [{ label: t("app.undo"), run: () => void paper.travel("undo") }],
  });
}
// Changed underneath, as by undoing: what is seen is not what there would be.
onPulse(() => {
  const now = shrinking.get();
  if (now && now.paper.doc.revision !== now.revision) end(now.paper);
});
