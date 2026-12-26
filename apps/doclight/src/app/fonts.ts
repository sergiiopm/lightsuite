/**
 * The fonts of the open documents. Windows has most of them. Those of Office come from where Office keeps them on
 * this PC, and what is on neither is drawn with the closest font, said in a notice and before anything that depends
 * on where the lines and pages end.
 */
import "@/app/locales/fonts";
import { backend, type DocxContent } from "@/app/backend";
import { fontsDrawnIn, fontsMissingIn } from "@/app/drawings";
import { getLanguage, t } from "@/app/i18n";
import { ask, dismissTag, notify } from "@/app/messages";
import { activeDocument, onQuiet, type OpenDocument } from "@/app/session";
import { declareFonts, getParts, loadFonts, usedFonts, type FontUse } from "@/editor/core";
import { within } from "@/app/wait";
import { getLayout } from "@/layout";

/** Answers of the backend by name, true for a font that this PC does not have. */
const known = new Map<string, Promise<boolean>>();

/** Asks where these fonts are, once for each, and tells the page. */
export async function look(names: string[]): Promise<void> {
  const fresh = [...new Set(names)].filter((name) => !known.has(name.toLowerCase()));
  if (fresh.length) {
    const asked = backend.findFonts(fresh).then((sources) => {
      declareFonts(sources);
      return new Map(sources.map(({ name, installed, faces, local }) => [name.toLowerCase(), !installed && !faces.length && !local?.length]));
    });
    // Without an answer, nothing is said about the font, and it is asked for again the next time.
    asked.catch(() => fresh.forEach((name) => known.delete(name.toLowerCase())));
    for (const name of fresh) known.set(name.toLowerCase(), asked.then((missing) => missing.get(name.toLowerCase()) ?? false, () => false));
  }
  await Promise.all(names.map((name) => known.get(name.toLowerCase())));
}

/** Names of those that the browser refuses, though Office has them. */
async function bring(uses: FontUse[]): Promise<Set<string>> {
  await look(uses.map(({ name }) => name));
  return loadFonts(uses);
}

/** A few milliseconds when the fonts are at hand. After this the document opens, and is laid out again when they arrive. */
const PATIENCE = 400;
/** Before a document is drawn, so that it is not laid out twice. */
export async function prepareFonts({ body, parts }: DocxContent): Promise<void> {
  await Promise.race([bring(usedFonts(body, parts)).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
}

const usesOf = ({ editor }: OpenDocument): FontUse[] => usedFonts(editor.state.doc, getParts(editor.state));

/** For the fonts of this PC, which take milliseconds, and for the pages, when somebody waits for them. */
const FONT_LIMIT = 8000;
const PAGES_LIMIT = 20_000;

/** The same as `missingFonts` in a time that a person can wait. A font that has not arrived by then counts as missing. */
export async function missingFonts(target: OpenDocument): Promise<string[]> {
  try {
    return await within(FONT_LIMIT, awaitFonts(target));
  } catch {
    const late = [...usesOf(target), ...drawnWith(target)].filter(({ name }) => !document.fonts.check(`16px "${name.replace(/["\\]/g, "")}"`)).map(({ name }) => name);
    return [...new Set(late)].sort((a, b) => a.localeCompare(b));
  }
}

/** The drawings do not say in which of its four looks each font is. */
const drawnWith = (target: OpenDocument): FontUse[] =>
  fontsDrawnIn(target).flatMap((name) => [false, true].flatMap((bold) => [false, true].map((italic) => ({ name, bold, italic }))));

/** Fonts of a document that are drawn with another one, once the rest are on the page. */
async function awaitFonts(target: OpenDocument): Promise<string[]> {
  const uses = [...usesOf(target), ...drawnWith(target)];
  const refused = await bring(uses);
  const names = new Map(uses.map(({ name }) => [name.toLowerCase(), name]));
  const missing = await Promise.all([...names.keys()].map(async (key) => refused.has(key) || await known.get(key)));
  const all = new Set([...[...names.values()].filter((_, index) => missing[index]), ...fontsMissingIn(target)]);
  return [...all].sort((a, b) => a.localeCompare(b));
}

/** What was last said in each document. */
const told = new WeakMap<OpenDocument, string>();
async function tell(target: OpenDocument): Promise<void> {
  // One that was never saved is not waited for by any page of Word.
  const missing = target.view.format === "docx" && target.view.path ? await awaitFonts(target) : (await bring(usesOf(target)), []);
  const names = missing.join("\n");
  if (names === (told.get(target) ?? "") || target.editor.isDestroyed) return;
  told.set(target, names);
  if (missing.length) notify({ document: target.key, tag: "fonts", lasting: true, text: t("fonts.missing", { names: listOf(missing), count: missing.length }) });
  else dismissTag("fonts", target.key);
}
export const listOf = (names: string[]) => new Intl.ListFormat(getLanguage()).format(names);

/** Also what is pasted or written later with another font. */
export function followFonts(): void {
  onQuiet(() => {
    const target = activeDocument();
    if (target) void tell(target).catch(() => undefined);
  });
}

const agreed = new WeakMap<OpenDocument, Set<string>>();
/**
 * Before writing page numbers. Waits for the fonts and the pages, and asks if a font is missing: once for
 * each document while the fonts are the same. False if the person prefers not to go on.
 */
export async function confirmFonts(target: OpenDocument): Promise<boolean> {
  const missing = await missingFonts(target);
  const layout = getLayout(target.editor.view);
  await within(PAGES_LIMIT, layout?.whenComplete() ?? Promise.resolve()).catch(() => layout?.flush());
  if (target.editor.isDestroyed) return false;
  if (!missing.length) return true;
  const key = missing.join("\n");
  if (agreed.get(target)?.has(key)) return true;
  const answer = await ask({
    title: t("fonts.askTitle", { names: listOf(missing), count: missing.length }), text: t("fonts.askPages"),
    cancel: "cancel",
    choices: [{ value: "cancel", label: t("common.cancel") }, { value: "go", label: t("fonts.goPages"), variant: "primary" }],
  });
  if (answer !== "go") return false;
  agreed.set(target, (agreed.get(target) ?? new Set()).add(key));
  return true;
}
