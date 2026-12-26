/** PDF and printing. Whatever happens, the person sees either the result or what went wrong. */
import "@/app/locales/files";
import "@/app/locales/output";
import { backend, describeError } from "@/app/backend";
import { drawnIn } from "@/app/drawings";
import { listOf, missingFonts } from "@/app/fonts";
import { t } from "@/app/i18n";
import { ask, dismissTag, notify } from "@/app/messages";
import { activeDocument, type OpenDocument } from "@/app/session";
import { simplerIn, undrawnIn } from "@/app/undrawn";
import { TooLong, within } from "@/app/wait";
import { drawingsReady, getParts } from "@/editor/core";
import { getLayout, printPages, WORD_RESOLUTION } from "@/layout";

type Use = "pdf" | "print";

/** What is not drawn by then is named as missing. */
const DRAWINGS_LIMIT = 15_000;

const agreed = new WeakMap<OpenDocument, Set<string>>();

/**
 * One question about everything that will not be on paper as in Word: objects that are not drawn and fonts that are
 * not here. Once for each use of a document while the answer would be the same. False if the person prefers not to go on.
 */
async function confirmOutput(target: OpenDocument, use: Use): Promise<boolean> {
  await drawingsReady(DRAWINGS_LIMIT);
  // Without a file there are no pages of Word to match.
  const fonts = target.view.path ? await missingFonts(target) : [];
  if (target.editor.isDestroyed) return false;
  const found = [target.editor.state.doc.toJSON(), getParts(target.editor.state), drawnIn(target)] as const;
  const undrawn = undrawnIn(...found);
  const simpler = simplerIn(...found);
  if (!fonts.length && !undrawn.size && !simpler.length) return true;
  const count = [...undrawn.values()].reduce((sum, value) => sum + value, 0);
  const key = JSON.stringify([use, fonts, simpler, ...undrawn]);
  if (agreed.get(target)?.has(key)) return true;
  const features = listOf([...undrawn].map(([kind, number]) => t(`output.${kind}`, { count: number })));
  const names = listOf(fonts);
  // A chart in thousands shows other numbers, which is more than being simpler.
  const without = listOf(simpler.filter((kind) => kind !== "displayUnits").map((kind) => t(`output.no_${kind}`)));
  const units = simpler.includes("displayUnits") && t("output.units");
  const answer = await ask({
    title: count ? t(use === "pdf" ? "output.pdfTitle" : "output.printTitle", { features, count })
      : fonts.length ? t("fonts.askTitle", { names, count: fonts.length })
      : t(use === "pdf" ? "output.pdfSimpler" : "output.printSimpler"),
    text: [
      count > 0 && t("output.why", { count }),
      fonts.length > 0 && (count ? t("output.font", { names, count: fonts.length }) : t(use === "pdf" ? "fonts.askPdf" : "output.printFont")),
      without && t(count || fonts.length ? "output.alsoSimpler" : "output.simpler", { features: without }),
      units,
    ].filter(Boolean).join(" "),
    cancel: "cancel",
    choices: [
      { value: "cancel", label: t("common.cancel") },
      { value: "go", label: t(use === "pdf" ? "fonts.goPdf" : "output.goPrint"), variant: "primary" },
    ],
  });
  if (answer !== "go") return false;
  agreed.set(target, (agreed.get(target) ?? new Set()).add(key));
  return true;
}

/** Less than the time that `page.rs` gives to WebView2, whose error says nothing to a person. */
const PDF_LIMIT = 290_000;
/** From here the person is told that something is being done. */
const SLOW = 1000;
const TAG = "output";
let busy: OpenDocument | null = null;

/** Its pages are gone, but the person may still wait for them. */
class Closed extends Error {}
const working = (target: OpenDocument) =>
  notify({ document: target.key, tag: TAG, lasting: true, text: t("output.working", { name: target.view.title }) });

/** One at a time: two copies of the pages would go in the same PDF. */
async function output(target: OpenDocument, use: Use, work: () => Promise<void>): Promise<void> {
  if (busy === target) return void working(target);
  if (busy) return void notify({ document: target.key, tag: TAG, lasting: true, text: t("output.busy", { name: busy.view.title }) });
  busy = target;
  try {
    await work();
  } catch (error) {
    const reason = error instanceof TooLong ? t("output.tooLong") : error instanceof Closed ? t("output.closed", { name: target.view.title }) : describeError(error);
    notify({ tone: "error", text: t(use === "pdf" ? "files.pdfFailed" : "files.printFailed", { reason }) });
  } finally {
    busy = null;
    dismissTag(TAG);
  }
}

async function withPages(target: OpenDocument, work: () => Promise<void>, resolution?: number): Promise<void> {
  if (target.editor.isDestroyed) throw new Closed();
  // Those that no browser reads were in the question.
  const known = undrawnIn(target.editor.state.doc.toJSON(), getParts(target.editor.state)).get("oldImage") ?? 0;
  const slow = setTimeout(() => working(target), SLOW);
  const layout = getLayout(target.editor.view);
  const { mode } = target.layout;
  try {
    target.story?.close();
    if (mode === "web") layout?.setMode("pages");
    layout?.flush();
    // The pictures come a few at a time, and the document may be closed before the last one.
    await backend.holdPrinted(target.id);
    if (target.editor.isDestroyed) throw new Closed();
    const lost = await printPages(target.editor.view, work, { resolution });
    if (lost > known) notify({ tone: "error", document: target.editor.isDestroyed ? undefined : target.key, text: t("output.pictures", { count: lost - known }) });
  } finally {
    clearTimeout(slow);
    void backend.holdPrinted(null).catch(() => undefined);
    if (mode === "web" && !target.editor.isDestroyed) layout?.setMode("web");
  }
}

export async function print(target = activeDocument()): Promise<void> {
  if (!target) return;
  await output(target, "print", async () => {
    if (await confirmOutput(target, "print")) await withPages(target, () => backend.print());
  });
}

/** With the pictures at the resolution that Word gives them, or as they are in the document. */
export async function exportPdf(target = activeDocument(), pictures: "reduced" | "original" = "reduced"): Promise<void> {
  if (!target) return;
  await output(target, "pdf", async () => {
    if (!(await confirmOutput(target, "pdf"))) return;
    const { path, title } = target.view;
    const suggested = `${(path ?? title).replace(/\.(docx|docm|dotx|dotm|md|markdown|txt)$/i, "")}.pdf`;
    const chosen = await backend.pickSave({ suggested, formats: ["pdf"] });
    if (!chosen) return;
    await withPages(target, async () => {
      const saved = await within(PDF_LIMIT, backend.exportPdf(chosen));
      notify({ text: t("files.pdfDone", { name: saved.name }), actions: [{ label: t("files.show"), run: () => void backend.showInFolder(saved.path) }] });
    }, pictures === "reduced" ? WORD_RESOLUTION : undefined);
  });
}
