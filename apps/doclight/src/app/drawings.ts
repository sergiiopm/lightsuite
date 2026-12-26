/**
 * The drawings of charts, diagrams and other objects that a document keeps as XML. The backend draws them in the
 * background, a few at a time and first those near the window. Each one is drawn once while its XML and its links are the
 * same, so copies, undo and a page that is built again have it at once.
 */
import "@/app/locales/drawings";
import { backend, type DrawnObject } from "@/app/backend";
import { look } from "@/app/fonts";
import { getLanguage, t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { refresh, type OpenDocument } from "@/app/session";
import type { Drawing, DrawingSource } from "@/editor/core";

/** What is drawn, by the label that the engine gives. The rest stays as a grey box, and is named before a PDF. */
const DRAWN: ReadonlySet<string> = new Set(["chart", "smartArt", "group", "canvas", "textBox", "image", "ole", "drawing", "shape"]);

const PAGE_FIELD = /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES|SECTION)\b/i;
/** With `{ IF { PAGE } = 1 ... }`, a drawing has the result that was last saved, which can be false in a page. */
function dependsOnPage(xml: string): boolean {
  // The instructions of the fields that are open, null once their result begins.
  const open: (string | null)[] = [];
  for (const [, mark, simple, piece] of xml.matchAll(/<w:fldChar\b[^>]*\bw:fldCharType="(\w+)"|<w:fldSimple\b[^>]*\bw:instr="([^"]*)"|<w:instrText\b[^>]*>([^<]*)/g)) {
    const last = open.length - 1;
    if (mark === "begin") open.push("");
    else if (piece !== undefined && typeof open[last] === "string") open[last] += piece;
    const own = simple ?? open[last];
    if (own && PAGE_FIELD.test(own) && open.slice(0, simple === undefined ? last : undefined).some((outer) => outer !== null)) return true;
    if (mark === "separate") open[last] = null;
    else if (mark === "end") open.pop();
  }
  return false;
}
const isDrawn = ({ label, xml }: DrawingSource): boolean => DRAWN.has(label) && !dependsOnPage(xml);

/** While they are drawn, nothing can be added to the document in the backend. */
const AT_ONCE = 4;
/** How long the next ones wait for a free moment. */
const PAUSE = 100;
/** A window more above and below. */
const NEAR = "100%";

interface Waiting {
  source: DrawingSource;
  hosts: HTMLElement[];
  isNear: boolean;
  resolve(drawing: Drawing | null): void;
}
interface Known {
  /** A drawing, null for what cannot be drawn, or one on its way. */
  drawings: Map<string, Drawing | null | Promise<Drawing | null>>;
  queue: Waiting[];
  isRunning: boolean;
  /** Fonts that the drawings ask for by their own name. */
  fonts: Set<string>;
  /** Fonts of the drawings that this PC does not have. */
  missing: Set<string>;
}

const known = new WeakMap<OpenDocument, Known>();
const of = (target: OpenDocument): Known => {
  let found = known.get(target);
  if (!found) known.set(target, (found = { drawings: new Map(), queue: [], isRunning: false, fonts: new Set(), missing: new Set() }));
  return found;
};
const keyOf = ({ xml, links, shape }: DrawingSource) => (shape ? JSON.stringify(shape) : `${JSON.stringify(links ?? null)}${xml}`);

export function drawingOf(target: OpenDocument, source: DrawingSource, host: HTMLElement): Drawing | null | Promise<Drawing | null> {
  const { drawings, queue } = of(target);
  const key = keyOf(source);
  const found = drawings.get(key);
  if (found === undefined && !isDrawn(source)) return null;
  if (found instanceof Promise) queue.find((item) => keyOf(item.source) === key)?.hosts.push(host);
  if (found !== undefined) return found;
  const drawing = new Promise<Drawing | null>((resolve) => queue.push({ source, hosts: [host], isNear: false, resolve }));
  drawings.set(key, drawing);
  void drawing.then((value) => drawings.set(key, value));
  void run(target);
  return drawing;
}

/** Only one that is already there. */
export const drawnIn = (target: OpenDocument) => (source: DrawingSource): Drawing | null => {
  const found = known.get(target)?.drawings.get(keyOf(source));
  return !found || found instanceof Promise ? null : found;
};
export const fontsDrawnIn = (target: OpenDocument): string[] => [...(known.get(target)?.fonts ?? [])];
export const fontsMissingIn = (target: OpenDocument): string[] => [...(known.get(target)?.missing ?? [])];

const NAMES = ["chart", "smartArt", "ole", "group", "canvas", "textBox", "drawing", "image"] as const;
/** What an object is, in the language of the interface. */
export function objectName(label: string): string {
  const name = NAMES.find((item) => item === label);
  return name ? t(`drawings.${name}`) : label;
}

/** It is only seen here, and nothing else on the page says so. */
export const onOpenEmbedded = (): void => void notify({ tag: "embedded", text: t("drawings.embedded") });

/** What waits for a frame does not wait for more: none comes while the window is hidden. */
const soon = (when: (ready: () => void) => void) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, PAUSE);
  when(() => {
    clearTimeout(timer);
    resolve();
  });
});
const free = () => new Promise<void>((resolve) => void requestIdleCallback(() => resolve(), { timeout: PAUSE }));

let count = 0;
async function run(target: OpenDocument): Promise<void> {
  const state = of(target);
  if (state.isRunning) return;
  state.isRunning = true;
  // First the document is on the page.
  await soon((ready) => requestAnimationFrame(ready));
  let looked = () => {};
  const seen = new IntersectionObserver((entries) => {
    for (const { target: host, isIntersecting } of entries) {
      if (isIntersecting) for (const item of state.queue) if (item.hosts.includes(host as HTMLElement)) item.isNear = true;
    }
    looked();
  }, { root: target.element, rootMargin: NEAR });
  const watched = new Set<HTMLElement>();
  try {
    while (state.queue.length) {
      const hosts = state.queue.flatMap((item) => item.hosts).filter((host) => !watched.has(host));
      if (hosts.length) {
        await soon((ready) => {
          looked = ready;
          for (const host of hosts) {
            seen.observe(host);
            watched.add(host);
          }
        });
      }
      state.queue.sort((a, b) => Number(b.isNear) - Number(a.isNear));
      await draw(target, state, state.queue.splice(0, AT_ONCE));
      if (state.queue.length) await free();
    }
  } finally {
    seen.disconnect();
    state.isRunning = false;
  }
}

async function draw(target: OpenDocument, state: Known, batch: Waiting[]): Promise<void> {
  try {
    const objects = batch.map(({ source: { xml, links, shape } }) => ({ xml, links, shape, name: `o${++count}` }));
    const [{ style, faces }, drawn] = await Promise.all([rules(), backend.drawObjects(target.id, objects, getLanguage())]);
    const fonts = new Set(drawn.flatMap((object) => (object ? fontsOf(object) : [])));
    declareFaces(faces, fonts);
    await look([...fonts]).catch(() => undefined);
    batch.forEach(({ resolve }, index) => {
      const object = drawn[index];
      resolve(object && { html: object.html, width: object.width, height: object.height, lacks: object.lacks, simpler: object.simpler, css: style });
    });
    const before = state.missing.size + state.fonts.size;
    for (const object of drawn) if (object) for (const [font, other] of familiesOf(object)) if (font && !other) state.fonts.add(font);
    for (const object of drawn) for (const font of object?.fonts ?? []) state.missing.add(font);
    if (state.missing.size + state.fonts.size > before) refresh();
  } catch {
    // Closed meanwhile, or the backend failed: the boxes stay.
    for (const { resolve } of batch) resolve(null);
  }
}

let asked: ReturnType<typeof backend.drawingRules> | null = null;
function rules() {
  asked ??= backend.drawingRules();
  asked.catch(() => { asked = null; });
  return asked;
}

/** Names in `font-family:'Aptos'` and in `font:400 10px 'Aptos'`. */
export const fontsOf = (object: Pick<DrawnObject, "html">): string[] => [...new Set(familiesOf(object).flat())];
/** With a second name, the first one takes the place of a font that is not here, and may not be here either. */
const familiesOf = ({ html }: Pick<DrawnObject, "html">): string[][] =>
  [...html.matchAll(/\bfont(?:-family)?:([^;"]*)/g)].map(([, value]) => [...value.matchAll(/'([^']+)'/g)].map(([, name]) => name));

const declared = new Set<string>();
/** Only those in use, and in the page: a rule for a font does nothing in the tree of a drawing. */
function declareFaces(faces: string, fonts: Set<string>): void {
  const wanted = new Set([...fonts].map((name) => name.toLowerCase()).filter((name) => !declared.has(name)));
  if (!wanted.size) return;
  for (const name of wanted) declared.add(name);
  const text = (faces.match(/@font-face\{[^}]*\}/g) ?? []).filter((rule) => wanted.has((/font-family:'([^']*)'/.exec(rule)?.[1] ?? "").toLowerCase())).join("");
  if (text) document.head.append(Object.assign(document.createElement("style"), { className: "dl-drawing-fonts", textContent: text }));
}
