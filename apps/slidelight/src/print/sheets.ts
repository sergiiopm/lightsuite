/**
 * The pages that go to a PDF or to paper. One builder for both, and for the preview of the dialog.
 *
 * Everything takes its size from its page by CSS alone, because the paper is chosen in the dialog of
 * Windows, when no script can run any more.
 */
import { t } from "@/app/i18n";
import { prepare, styles } from "~/stage/drawing";
import type { Deck } from "~/app/deck";
import { plain } from "~/app/model";

export type Kind = "slides" | "notes" | "handout";
export const PER_PAGE = [2, 3, 4, 6, 9] as const;
export interface Choice { kind: Kind; per: (typeof PER_PAGE)[number]; hidden: boolean }
/** Where it goes: a page of its own size, or whatever paper there is in the printer. */
export type Target = "pdf" | "paper";

/** In millimetres. */
export interface Paper { name: "A4" | "letter"; width: number; height: number }
const LETTER = ["US", "CA", "MX", "CL", "CO", "CR", "DO", "GT", "PA", "PH", "PR", "SV", "VE"];
export function paper(language = navigator.language): Paper {
  let region: string | undefined;
  try {
    ({ region } = new Intl.Locale(language).maximize());
  } catch {
    // A language that nobody knows.
  }
  return region && LETTER.includes(region) ? { name: "letter", width: 215.9, height: 279.4 } : { name: "A4", width: 210, height: 297 };
}
/** Of the sheets that are not a slide alone. */
export const MARGIN = 14;

export const chosenSlides = (deck: Deck, { hidden }: Pick<Choice, "hidden">): number[] => deck.order.filter((id) => hidden || !deck.slides.get(id)?.hidden);
/** Null when only laying them out can tell, as with notes that go on in another page. */
export const pagesOf = (slides: number, { kind, per }: Choice): number | null => (kind === "slides" ? slides : kind === "handout" ? Math.ceil(slides / per) : null);

/** The rule of the page. A slide alone is a page exactly of its size. */
export function pageRule(size: readonly [number, number], { kind }: Choice, target: Target): string {
  if (kind === "slides") return target === "pdf" ? `size: ${size[0]}px ${size[1]}px; margin: 0` : `size: ${size[0] > size[1] ? "landscape" : "portrait"}; margin: 10mm`;
  return `size: ${target === "pdf" ? `${paper().name} ` : ""}portrait; margin: ${MARGIN}mm`;
}

const tag = (name: string, className: string, ...children: (Node | string)[]): HTMLElement => {
  const element = document.createElement(name);
  element.className = className;
  element.append(...children);
  return element;
};

/** Only what a browser or a mail program opens. */
const SAFE = /^(https?|mailto):/i;
/** For readers of the PDF: titles make its outline, and links work. */
function enrich(section: Element, title: string): void {
  const letters = (text: string) => text.replace(/[\s\u200b]+/g, " ").trim();
  const wanted = letters(title);
  const box = wanted && [...section.querySelectorAll(".s[data-id] > .t")].find((node) => letters(node.textContent) === wanted);
  if (box) {
    box.setAttribute("role", "heading");
    box.setAttribute("aria-level", "1");
  }
  for (const run of section.querySelectorAll<HTMLElement>("[data-link]")) {
    if (!SAFE.test(run.dataset.link!)) continue;
    const link = document.createElement("a");
    link.href = run.dataset.link!;
    link.style.color = "inherit";
    link.style.textDecoration = "none";
    run.replaceWith(link);
    link.append(run);
  }
}

let sheet: CSSStyleSheet | null = null;
/** A slide as wide as its place, whatever that ends up being. */
function slideOf(deck: Deck, id: number, html: string): HTMLElement {
  const [width, height] = deck.size;
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(`:host { display: block; position: relative; overflow: hidden; container-type: inline-size; }
      /* Over the slide, because a white one ends nowhere on paper. */
      :host(:not([data-real]))::after { content: ""; position: absolute; inset: 0; border: .5pt solid #a7abb2; }
      section { position: absolute !important; left: 0; top: 0; transform-origin: 0 0; } :host(:not([data-real])) section { transform: scale(tan(atan2(100cqw, var(--w)))); } ${styles()}`);
  }
  const host = tag("div", "print-slide");
  host.style.cssText = `--w: ${width}px; --ratio: ${width / height}; aspect-ratio: ${width} / ${height}`;
  const root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [sheet];
  root.innerHTML = html;
  const section = root.querySelector("section");
  if (section) enrich(section, plain(deck.slides.get(id)?.title ?? []));
  return host;
}

export interface Sheets { pages: HTMLElement[]; blank: number[] }
/** `only`: no more than these many pages, for the preview. */
export async function build(deck: Deck, choice: Choice, target: Target, only = Infinity): Promise<Sheets> {
  await prepare();
  const { kind, per } = choice;
  const each = kind === "handout" ? per : 1;
  const all = chosenSlides(deck, choice);
  const ids = all.slice(0, only * each);
  const blank: number[] = [];
  const drawn = new Map<number, HTMLElement>();
  for (const id of ids) {
    const html = await deck.draw(id).catch(() => {
      blank.push(deck.order.indexOf(id) + 1);
      return "";
    });
    drawn.set(id, slideOf(deck, id, html));
  }
  const number = (id: number) => deck.order.indexOf(id) + 1;
  const pages: HTMLElement[] = [];
  if (kind === "slides") {
    for (const id of ids) {
      const slide = drawn.get(id)!;
      const page = tag("section", "print-sheet print-one", slide);
      if (target === "pdf") {
        slide.dataset.real = "";
        page.dataset.real = "";
        page.style.cssText = `width: ${deck.size[0]}px; height: ${deck.size[1]}px`;
      }
      pages.push(page);
    }
  } else if (kind === "notes") {
    for (const id of ids) {
      const notes = (deck.slides.get(id)?.notes ?? "").split(/\r?\n/).map((line) => tag("p", "", line || "\u00a0"));
      pages.push(tag("section", "print-notes",
        tag("header", "", tag("span", "", deck.view.title), tag("span", "", t("print.number", { at: number(id) }))), drawn.get(id)!, tag("div", "print-said", ...notes)));
    }
  } else {
    for (let at = 0; at < ids.length; at += per) {
      const cells = ids.slice(at, at + per).map((id) => tag("figure", "", tag("div", "print-room", drawn.get(id)!), tag("figcaption", "", String(number(id))),
        ...(per === 3 ? [tag("div", "print-lines", ...Array.from({ length: 7 }, () => tag("i", "")))] : [])));
      const grid = tag("div", "print-grid", ...cells);
      grid.dataset.per = String(per);
      pages.push(tag("section", "print-sheet print-handout", tag("header", "", tag("span", "", deck.view.title), tag("span", "", `${at / per + 1} / ${Math.ceil(all.length / per)}`)), grid));
    }
  }
  return { pages, blank };
}

/** Until every picture and font of the pages is there. One that is lost does not stop the rest. */
export async function settled(root: HTMLElement): Promise<void> {
  const waits: Promise<unknown>[] = [document.fonts.ready];
  const urls = new Set<string>();
  for (const { shadowRoot } of root.querySelectorAll(".print-slide")) {
    for (const [, url] of shadowRoot!.innerHTML.matchAll(/(?:href="|url\((?:&quot;|"|')?)(http:\/\/slidelight-media[^"')&]+)/g)) urls.add(url);
    for (const image of shadowRoot!.querySelectorAll("image")) {
      waits.push(new Promise((resolve) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      }));
    }
  }
  const kept = [...urls].map((url) => {
    const image = new Image();
    image.src = url;
    waits.push(image.decode().catch(() => undefined));
    return image;
  });
  const late = new Promise((resolve) => setTimeout(resolve, 30_000));
  await Promise.race([Promise.all(waits), late]);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  kept.length = 0;
}
