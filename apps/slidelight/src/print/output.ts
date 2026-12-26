/** Makes a PDF of a deck, or takes it to the print dialog of Windows. */
import "./locales";
import { t } from "@/app/i18n";
import { dismiss, notify } from "@/app/messages";
import { createStore } from "@/app/store";
import { backend, describeError } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { build, pageRule, settled, type Choice, type Target } from "./sheets";

/** The deck whose dialog is open. */
export const printing = createStore<Deck | null>(null);

let clear: (() => void) | null = null;
/** Lays the pages out where only paper sees them. They stay until `clear`. */
async function lay(deck: Deck, choice: Choice, target: Target): Promise<number[]> {
  clear?.();
  await deck.flush();
  const { pages, blank } = await build(deck, choice, target);
  const root = document.createElement("div");
  root.className = "print-root";
  root.setAttribute("aria-hidden", "true");
  const rule = document.createElement("style");
  rule.textContent = `@page { ${pageRule(deck.size, choice, target)} }`;
  root.append(rule, ...pages);
  const { title } = document;
  document.body.append(root);
  // The title inside the PDF, and the name of the work in the queue of the printer.
  document.title = deck.view.title;
  clear = () => {
    clear = null;
    root.remove();
    document.title = title;
  };
  await settled(root);
  // Out of sight they are out of the tree of accessibility too, but not on paper.
  root.removeAttribute("aria-hidden");
  return blank;
}
const warn = (deck: Deck, blank: number[]) => {
  if (blank.length) notify({ document: deck.key, tag: "blank", text: t("print.blank", { count: blank.length, list: blank.join(", ") }) });
};

/** Something is on its way out. */
let busy = false;
/** What takes long says so. The dialog is closed by now: while it is open, the rest of the page is out of reach for the readers of a PDF. */
async function out(deck: Deck, failed: "print.failed" | "print.paperFailed", work: () => Promise<void>): Promise<void> {
  busy = true;
  let slow = 0;
  const timer = window.setTimeout(() => { slow = notify({ document: deck.key, tag: "print", text: t("print.working"), lasting: true }); }, 600);
  try {
    await work();
  } catch (error) {
    clear?.();
    notify({ tone: "error", document: deck.key, tag: "print", text: t(failed, { reason: describeError(error) }) });
  } finally {
    clearTimeout(timer);
    dismiss(slow);
    busy = false;
  }
}
export const isBusy = (): boolean => busy;

/** `chosen`: there is a place for the file, and the dialog can go. */
export async function savePdf(deck: Deck, choice: Choice, chosen: () => void): Promise<void> {
  await out(deck, "print.failed", async () => {
    const { path, title } = deck.view;
    const file = await backend.pickSave(`${(path ?? title).replace(/\.(pptx|pptm|ppsx|potx)$/i, "")}.pdf`, "pdf");
    if (!file) return;
    chosen();
    const blank = await lay(deck, choice, "pdf");
    await backend.exportPdf(file);
    clear?.();
    warn(deck, blank);
    notify({ document: deck.key, tag: "print", text: t("print.done", { name: file.replace(/^.*[\\/]/, "") }), actions: [{ label: t("print.show"), run: () => void backend.showInFolder(file) }] });
  });
}
export const printPaper = (deck: Deck, choice: Choice): Promise<void> => out(deck, "print.paperFailed", async () => {
  const blank = await lay(deck, choice, "paper");
  // The pages are read when the person accepts, which can be much later.
  window.addEventListener("afterprint", () => clear?.(), { once: true });
  await backend.printPage();
  warn(deck, blank);
});
