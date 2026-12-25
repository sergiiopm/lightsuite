/** Keeps the pages of an editor view up to date: what to measure, what to lay out again and when. */
import type { Node as PmNode, Schema } from "@tiptap/pm/model";
import type { EditorState, PluginKey, Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { charStyleClass } from "@/editor/core/styles/classes";
import type { DocumentParts, NodeJson, Section, Settings } from "@/model/document";
import { MIN_STRIP, columnArea, exclusionElement, exclusionFor, objectArea, type Exclusion } from "./anchors";
import { moveBox, type Box, type TableBox } from "./boxes";
import { Chrome } from "./chrome";
import {
  breakDecorations, clipDecoration, columnDecoration, difference, insetDecoration, markDecoration, narrowDecoration, specOf, type LayoutSpec, type Wanted,
} from "./decorations";
import {
  PX_PER_TWIP, formatPageNumber, pageGeometry, resolveStory, storyVariant, type PageGeometry, type StoryKind, type Variant,
} from "./geometry";
import { Measurer, blockElement, flatten, onlyTextDiffers, type FlatBlock, type LineGap } from "./measure";
import { endnotesOf, placeEndnotes } from "./endnotes";
import { beneathText, endnotesBySection, numberNotes, type NoteRef } from "./note-numbers";
import { floatingOf, wrapOutline, wrapSide } from "./floating";
import { flowDecorations, outlineSpan, slotsAround, type FlowStyle } from "./flow";
import { firstBaseline, flowBottom, flowTop, textBaselines } from "./frames";
import { borderElement, countLines, marksOf, type LineCount, type NumberedLine } from "./page-marks";
import { firstStart, layoutPage, pagePitch, sameStart, type Break, type LayoutEnv, type PageLayout, type PlacedBox } from "./paginate";
import { buildPrint } from "./print";
import { clearSpaces, measureSpace, spaceCss, tableCss } from "./spaces";
import { Stories, type StoryContext } from "./stories";
import type { LayoutInfo, LayoutMeta, LayoutPluginState, NoteKind, PageInfo, PaginationOptions, StoryEditRequest, ViewMode } from "./types";

const FIRST_BLOCKS = 120;
const CHUNK_MS = 12;
export const PENDING_MIN = 260;
/** Letters from which no block at all is laid out by the browser until the engine measures it. */
export const LONG_DOCUMENT = 200_000;
/** For finding where the pages of very long paragraphs start, before the window gets a turn. */
const CUTS_MS = 24;
const MAX_PASSES = 6;
/** From this many blocks, the ones far from the window are not painted. */
const FAR_MIN = 400;
const JUMP_KEYS = /^(?:Home|End|PageUp|PageDown|a|A)$/;

/** Top-level blocks, both ends included. */
type Range = [from: number, to: number];
type DescElement = HTMLElement & { pmViewDesc?: { node?: PmNode } };

/** Tracking changes or the language have no effect on pages. */
const sameSettings = (a: Settings, b: Settings) => a === b ||
  (a.evenAndOddHeaders === b.evenAndOddHeaders && a.defaultTabStop === b.defaultTabStop && a.compatibilityMode === b.compatibilityMode &&
    a.endnotes?.position === b.endnotes?.position && a.bordersSkipHeader === b.bordersSkipHeader && a.bordersSkipFooter === b.bordersSkipFooter);

export class LayoutEngine {
  private boxes: Box[] = [];
  private pages: PageLayout[] = [];
  private tops: number[] = [];
  /** Blocks in the document, measured or not. */
  private total = 0;
  private sections: Section[] = [];
  private geometries: PageGeometry[] = [];
  private stageWidth = 0;
  private baseWidth = 0;
  private uniform = true;
  private parts: DocumentParts;
  private noteLabels = { footnote: new Map<string, string>(), endnote: new Map<string, string>() };
  /** In reading order. */
  private noteRefs: (NoteRef & { pos: number })[] = [];
  private readonly noteOf = new Map<string, NoteRef>();
  /** Endnotes after each section. */
  private endnotes: string[][] = [];
  private notesByPage = false;
  private renumbering = false;
  /** The endnotes changed, and may go pages after their references. */
  private endnotesMoved = false;
  private readonly measurer: Measurer;
  private readonly stories: Stories;
  private readonly chrome: Chrome;
  private readonly host = document.createElement("div");
  private readonly pendingStyle = document.createElement("style");
  private readonly farStyle = document.createElement("style");
  private readonly spaceStyle = document.createElement("style");
  private far: Range[] | null = null;
  private farPause: ReturnType<typeof setTimeout> | undefined;
  private exclusions: (Exclusion & { id: string })[] = [];
  private scheduled = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;
  private destroyed = false;
  private running = false;
  private full = true;
  private dirty: { from: number; to: number } | null = null;
  private relayPages = false;
  /** Pages laid out whose spacers wait for the rest of a very long paragraph. */
  private waitingCuts: { from: number; to: number } | null = null;
  private slices = false;
  private recordTable = false;
  private scrollAfter = false;
  private zoom: number;
  private unscaled = false;
  private mode: ViewMode;
  private revision = 0;
  private scroller: HTMLElement | null = null;
  private stage: HTMLElement | null = null;
  private editing: { page: number; kind: StoryKind | NoteKind; id: string; host: HTMLElement } | null = null;
  private waiting: (() => void)[] = [];
  private lastInfo = "";
  private ratio = 1;
  /** Heights on screen, spacers included, of the last table that was edited. */
  private edited: { box: TableBox; height: number; rows: number[] } | null = null;
  private resizeObserver: ResizeObserver | null = null;
  /** Tab widths are set by the editor after layout; those paragraphs are checked again. */
  private readonly lateObserver = new ResizeObserver((entries) => this.onLateResize(entries));
  /** Work done, for tests and benchmarks. */
  readonly stats = { runs: 0, pagesLaid: 0, boxesMeasured: 0, dispatches: 0, fast: 0 };

  constructor(
    private view: EditorView,
    private readonly key: PluginKey<LayoutPluginState>,
    private readonly options: PaginationOptions,
  ) {
    this.zoom = options.zoom ?? 1;
    this.mode = options.mode ?? "pages";
    this.parts = options.parts(view.state);
    this.host.className = "dl-measure-host";
    this.measurer = new Measurer({
      view,
      scale: () => this.scale,
      props: (node) => this.options.paragraphProps(node, this.parts),
      lineGaps: (from, to) => this.lineGaps(from, to),
      hasTopGap: (pos) => this.set.find(pos, pos + 1, (spec) => (spec as LayoutSpec).top === true).some((d) => d.from === pos),
      floor: (value) => Math.floor(value * 64 * this.ratio + 0.001) / (64 * this.ratio),
      hasShift: (from, to) => this.set.find(from, to, (spec) => (spec as LayoutSpec).key?.startsWith("shift|")).some((d) => d.from > from),
      copyHost: () => this.copyHost(),
      hasGaps: (from, to) => this.set.find(from, to, (spec) => spec.dl === "gap").some((d) => d.from > from && d.to < to),
    });
    this.stories = new Stories(view.state.schema, () => this.attachHost(), () => this.rootClass(), () => 1, options.renderStory, {
      props: (node) => this.options.paragraphProps(node, this.parts),
      defaultStop: () => this.parts.settings.defaultTabStop,
    }, {
      draw: (node) => this.drawObject(node),
      loaded: () => {
        this.revision += 1;
        this.onScroll();
      },
    });
    this.chrome = new Chrome({
      pages: () => this.pages,
      pageTop: (index) => this.tops[index] ?? 0,
      story: (page, kind) => this.storyFor(page, kind),
      note: (kind, _page, slice) => this.noteFor(kind, slice),
      noteSeparator: () => this.stories.noteSeparator(),
      tableElement: (box) => this.elementOf(box) as HTMLTableElement | null,
      revision: () => this.revision,
      border: (page) => this.borderFor(page),
      linesKey: (index) => this.linesKey(index),
      lineNumbers: (index) => this.lineNumbers(index),
      numberClass: () => this.numberClass(),
      rootClass: () => this.rootClass(),
      onStory: (page, kind, event) => this.openStory(page, kind, event),
      onNote: (page, kind, id, event) => this.options.onNoteClick?.({ kind, id, page: page + 1, event }),
    });
    view.dom.addEventListener("load", this.onLoad, true);
    view.dom.addEventListener("compositionend", this.onCompositionEnd);
    view.dom.addEventListener("keydown", this.onKeyDown, true);
    document.fonts?.addEventListener("loadingdone", this.onFonts);
    window.addEventListener("resize", this.onResize);
    this.renderSpaces();
    this.schedule();
  }

  // ---------------------------------------------------------------- plugin view

  update(view: EditorView, previous: EditorState): void {
    this.view = view;
    const parts = this.options.parts(view.state);
    if (parts !== this.parts) this.partsChanged(parts);
    if (previous.doc !== view.state.doc) this.schedule();
  }

  noteTransaction(tr: Transaction): void {
    if (tr.scrolledIntoView && tr.docChanged) this.scrollAfter = true;
    // Putting the caret in a hidden block makes Chromium look through the whole document for a visible place.
    if (!this.far || !(tr.selectionSet || tr.docChanged)) return;
    const { $anchor, $head } = tr.selection;
    const ends = [$anchor.index(0), $head.index(0)];
    if (ends.every((index) => this.isNear(index))) return;
    this.showOnly([...this.far, ...ends.map((index): Range => [index, index + this.exclusions.length])]);
  }

  destroy(): void {
    this.destroyed = true;
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    const { dom } = this.view;
    dom.removeEventListener("load", this.onLoad, true);
    dom.removeEventListener("compositionend", this.onCompositionEnd);
    dom.removeEventListener("keydown", this.onKeyDown, true);
    clearTimeout(this.farPause);
    this.farStyle.remove();
    this.spaceStyle.remove();
    dom.classList.remove("dl-far", "dl-pending", "dl-long");
    document.fonts?.removeEventListener("loadingdone", this.onFonts);
    window.removeEventListener("resize", this.onResize);
    this.scroller?.removeEventListener("scroll", this.onScroll);
    this.resizeObserver?.disconnect();
    this.lateObserver.disconnect();
    this.chrome.destroy();
    this.host.remove();
    this.pendingStyle.remove();
    this.settle();
  }

  private readonly onLoad = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;
    try {
      this.invalidateAt(this.view.posAtDOM(target, 0));
    } catch {
      // The image went away while it was loading.
    }
  };
  /** The browser will not move the caret to text that is not painted. */
  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (!this.far || !(event.ctrlKey || event.metaKey) || !JUMP_KEYS.test(event.key)) return;
    this.showAll();
    clearTimeout(this.farPause);
    this.farPause = setTimeout(() => {
      this.farPause = undefined;
      if (!this.destroyed) this.hideFar();
    }, 400);
  };

  private showAll(): void {
    this.far = null;
    this.view.dom.classList.remove("dl-far");
  }

  /**
   * With the focus in a long editor, Chromium reads all its painted text for the input
   * method on every frame. Blocks far from the window and the caret keep their layout but
   * are left out of that.
   */
  private hideFar(): void {
    const { doc, selection } = this.view.state;
    if (this.farPause !== undefined) return;
    if (doc.childCount < FAR_MIN || !this.complete || this.mode === "web") {
      if (this.far) this.showAll();
      return;
    }
    const [first, last] = this.visibleRange();
    const from = this.pages[first]?.placed[0]?.box ?? this.boxes[0];
    const to = this.pages[last]?.placed.at(-1)?.box ?? this.boxes.at(-1)!;
    // Exclusions are elements too, so leave a margin wider than any page has of them.
    const wanted: Range[] = [
      [this.topLevelIndex(from.pos), this.topLevelIndex(to.pos) + this.exclusions.length],
      [selection.$head.index(0), selection.$head.index(0) + this.exclusions.length],
    ];
    const size = (ranges: Range[]) => ranges.reduce((sum, [low, high]) => sum + high - low, 0);
    if (this.far && wanted.every(([low, high]) => this.isNear(low) && this.isNear(high)) && size(this.far) < size(wanted) * 2 + 220) return;
    this.showOnly(wanted);
  }

  private isNear(index: number): boolean {
    return Boolean(this.far?.some(([low, high]) => index >= low && index <= high));
  }

  /** Hides every block out of these ranges and a margin around them. */
  private showOnly(ranges: Range[]): void {
    const merged: Range[] = [];
    for (const [from, to] of ranges.map(([low, high]): Range => [Math.max(0, low - 30), high + 30]).sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
      else merged.push([from, to]);
    }
    this.far = merged;
    if (!this.farStyle.isConnected) this.stage?.append(this.farStyle);
    // `nth-child` counts from 1.
    const hidden = [`:nth-child(-n+${merged[0][0]})`, ...merged.map(([, to], index) =>
      `:nth-child(n+${to + 2})${merged[index + 1] ? `:nth-child(-n+${merged[index + 1][0]})` : ""}`)];
    this.farStyle.textContent = `${hidden.map((selector) => `.ProseMirror.dl-far>${selector}`).join()}{visibility:hidden}`;
    this.view.dom.classList.add("dl-far");
  }

  private readonly onFonts = () => {
    clearSpaces();
    this.renderSpaces();
    this.invalidate();
  };
  private readonly onCompositionEnd = () => {
    // Spacers inside the paragraph were left alone while the input method was at work.
    this.invalidateAt(this.view.state.selection.head);
  };
  private readonly onResize = () => {
    if (window.devicePixelRatio !== this.ratio && this.pages.length) {
      this.renderSpaces();
      this.invalidate();
    } else this.onScroll();
  };
  private onLateResize(entries: ResizeObserverEntry[]): void {
    if (this.destroyed || this.mode === "web") return;
    let changed = false;
    for (const { target } of entries) {
      const node = (target as DescElement).pmViewDesc?.node;
      if (!node || !target.isConnected) {
        this.lateObserver.unobserve(target);
        continue;
      }
      const index = this.boxAt(this.view.posAtDOM(target, 0));
      const box = this.boxes[index];
      if (!box || box.node !== node) continue;
      const gaps = this.lineGaps(box.pos, box.pos + node.nodeSize).reduce((sum, gap) => sum + gap.gap, 0);
      if (Math.abs(target.getBoundingClientRect().height / this.zoom - gaps - box.h) < 0.1) continue;
      this.markDirty(index, index);
      changed = true;
    }
    if (changed) this.run(false);
  }
  private readonly onScroll = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.destroyed) this.drawChrome();
    });
  };

  // ---------------------------------------------------------------- public API

  get info(): LayoutInfo {
    return {
      mode: this.mode, zoom: this.zoom, complete: this.complete,
      pageCount: this.mode === "web" ? 1 : Math.max(1, this.pages.length),
      currentPage: this.currentPage(),
      warnings: [],
    };
  }

  /** Blocks further down are not laid out by the browser yet. */
  get pending(): boolean {
    return this.view.dom.classList.contains("dl-pending");
  }

  get complete(): boolean {
    return !this.full && this.boxes.length === this.total && !this.waitingCuts;
  }

  whenComplete(): Promise<void> {
    if (this.complete && !this.scheduled && !this.timer) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  /** Finishes all pending layout now. */
  flush(): void {
    if (this.destroyed) return;
    this.run(true);
    while (!this.destroyed && this.mode === "pages" && !this.complete) this.run(true);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.settle();
  }

  /** Measures and lays out everything again: fonts, styles or the window changed. */
  invalidate(): void {
    this.measurer.clearCache();
    this.stories.clear();
    this.full = true;
    this.schedule();
  }

  invalidateAt(pos: number): void {
    const index = this.boxAt(pos);
    if (index >= 0) {
      this.markDirty(index, index);
      this.schedule();
    }
  }

  setZoom(zoom: number): void {
    if (!(zoom > 0) || zoom === this.zoom) return;
    const anchor = this.scrollAnchor();
    this.zoom = zoom;
    this.applyStage();
    if (anchor && this.scroller) this.scroller.scrollTop = this.stageOffset() + anchor * zoom;
    this.drawChrome();
    this.notify();
  }

  setMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.boxes = [];
    this.pages = [];
    this.tops = [];
    this.exclusions = [];
    this.full = true;
    if (mode === "web") this.view.dom.classList.remove("dl-pending", "dl-long");
    this.schedule();
  }

  scrollToPage(page: number, options: ScrollOptions = {}): void {
    if (this.mode === "web") return;
    if (page > this.pages.length && !this.complete) this.flush();
    const index = Math.max(0, Math.min(this.pages.length, page) - 1);
    const scroller = this.findScroller();
    scroller?.scrollTo({ top: this.stageOffset() + (this.tops[index] ?? 0) * this.zoom - 12, ...options });
    this.drawChrome();
  }

  /** Page of a document position, from 1. */
  pageAt(pos: number): number {
    if (this.pages.length === 0) return 1;
    let index = this.boxAt(pos);
    if (index < 0) index = this.boxes.length - 1;
    const box = this.boxes[index];
    const pages = this.pagesOf(index);
    if (pages.length < 2) return (pages[0] ?? 0) + 1;
    let found = pages[0];
    if (box.kind === "text") {
      for (const page of pages) {
        for (const brk of this.pages[page].breaks) {
          if (brk.box === box && brk.at === "line" && pos >= box.pos + 1 + box.lineStart(brk.line!)) found = page;
        }
      }
      this.measurer.leaveNatural();
      return found + 1;
    }
    const y = this.toStage(this.view.coordsAtPos(pos).top);
    return this.pageAtY(y) + 1;
  }

  pageInfo(page: number): PageInfo | null {
    const layout = this.pages[page - 1];
    if (!layout) return null;
    const { geometry, regions, placed } = layout;
    const first = placed[0]?.box;
    const last = placed.at(-1)?.box;
    return {
      page, label: formatPageNumber(layout.number, this.sections[layout.section]?.pageNumbers?.format),
      sectionId: this.sections[layout.section]?.id ?? "", blank: layout.blank,
      top: this.tops[page - 1], left: layout.x, width: geometry.width, height: geometry.height,
      bodyTop: layout.bodyTop, bodyBottom: layout.bodyBottom, regions: regions.length,
      notes: layout.notes.map(({ id, from, to }) => ({ id, from, to })),
      endnotes: endnotesOf(layout).flatMap(({ slices }) => slices).map(({ id, from, to }) => ({ id, from, to })),
      from: first ? this.startPos(layout) : -1, to: last ? last.pos + last.node.nodeSize : -1,
    };
  }

  private startPos(layout: PageLayout): number {
    const brk = layout.breaks[0];
    const box = layout.placed[0].box;
    const text = layout.start.text;
    if (text && box.kind === "text") {
      const pos = box.pos + 1 + box.lineStart(text.line);
      this.measurer.leaveNatural();
      return pos;
    }
    if (layout.start.row && box.kind === "table" && brk) {
      const pos = this.breakPos(brk) ?? box.rows[layout.start.row.row].cells()[0]?.pos - 1;
      this.measurer.leaveNatural();
      return pos;
    }
    return box.pos;
  }

  /** Where the text goes on in a row that is cut: the first cell with something left. */
  private breakPos({ box, at, line, cells }: Break): number | null {
    if (at === "line" && box.kind === "text") return box.pos + 1 + box.lineStart(line!);
    if (at === "block") return box.pos;
    for (const { brk } of cells) {
      const pos = brk && this.breakPos(brk);
      if (pos !== null) return pos;
    }
    return null;
  }

  // ---------------------------------------------------------------- headers and footers

  private openStory(page: number, kind: StoryKind, event?: MouseEvent): void {
    const layout = this.pages[page];
    if (!layout || !this.options.onEditStory) return;
    const id = resolveStory(this.sections, layout.section, kind, layout.variant);
    const request: StoryEditRequest = {
      page: page + 1, kind, variant: layout.variant, storyId: id,
      sectionId: this.sections[layout.section].id,
      inherited: !this.sections[layout.section][kind === "header" ? "headers" : "footers"][layout.variant],
      event: event ?? null,
    };
    this.options.onEditStory(request);
  }

  /** Element where the caller mounts an editor for the story shown on a page. */
  beginStoryEdit(page: number, kind: StoryKind): HTMLElement | null {
    this.endStoryEdit();
    const index = page - 1;
    const layout = this.pages[index];
    if (!layout) return null;
    this.chrome.show(...this.visibleRange(index), () => false, this.zoom);
    const root = this.chrome.over.querySelector<HTMLElement>(`.dl-page[data-page="${page}"]`);
    if (!root) return null;
    const shown = root.querySelector<HTMLElement>(`.dl-story[data-kind=${kind}]`);
    if (shown) shown.style.visibility = "hidden";
    this.chrome.hideBehind(index, kind);
    const id = resolveStory(this.sections, layout.section, kind, layout.variant) ?? "";
    const host = document.createElement("div");
    host.className = "dl-story-editor";
    host.dataset.kind = kind;
    const { geometry } = layout;
    host.style.cssText = `position:absolute;left:${geometry.left}px;width:${geometry.contentWidth}px;pointer-events:auto;user-select:text;` +
      (kind === "header" ? `top:${geometry.headerTop}px` : `bottom:${geometry.footerBottom}px`);
    root.append(host);
    this.editing = { page: index, kind, id, host };
    this.view.dom.style.opacity = "0.5";
    return host;
  }

  /**
   * Element over a note where the caller mounts an editor for it, on the page where the
   * note starts. It grows with its content, upwards for footnotes. Null when the note is
   * not in the text. Changes saved while it is open move it along with the note.
   */
  beginNoteEdit(kind: NoteKind, id: string): HTMLElement | null {
    this.endStoryEdit();
    this.flush();
    const index = this.pages.findIndex((page) => this.slicesOf(page, kind).some((slice) => slice.id === id));
    if (index < 0) return null;
    this.chrome.show(...this.visibleRange(index), () => false, this.zoom);
    const root = this.chrome.over.querySelector<HTMLElement>(`.dl-page[data-page="${index + 1}"]`);
    if (!root) return null;
    const host = document.createElement("div");
    host.className = `dl-story-editor ${this.rootClass()}`;
    host.dataset.kind = kind;
    root.append(host);
    this.editing = { page: index, kind, id, host };
    this.placeNoteEditor();
    return host;
  }

  private slicesOf(page: PageLayout, kind: NoteKind): readonly { id: string; from: number; to: number; height: number }[] {
    return kind === "footnote" ? page.notes : endnotesOf(page).flatMap((group) => group.slices);
  }

  private placeNoteEditor(): void {
    if (!this.editing) return;
    const { kind, id, host, page: index } = this.editing;
    const page = this.pages[index];
    if (kind === "header" || kind === "footer" || !page) return;
    const { geometry } = page;
    const slices = this.slicesOf(page, kind);
    const at = slices.findIndex((slice) => slice.id === id);
    const sides = `position:absolute;left:${geometry.left}px;width:${geometry.contentWidth}px;pointer-events:auto;user-select:text;`;
    if (at < 0) return;
    const label = this.noteLabel(kind, id);
    if (kind === "footnote" && page.notesTop !== null) {
      const above = slices.slice(0, at).reduce((sum, slice) => sum + slice.height, 0);
      host.style.cssText = `${sides}top:${page.notesTop + above}px;min-height:${slices[at].height}px`;
    } else if (kind === "footnote") {
      const below = slices.slice(at + 1).reduce((sum, slice) => sum + slice.height, 0);
      host.style.cssText = `${sides}bottom:${geometry.height - page.bodyBottom + below}px;min-height:${slices[at].height}px`;
    } else {
      const slice = endnotesOf(page).flatMap((group) => group.slices)[at];
      host.style.cssText = `${sides}top:${slice.y}px;min-height:${slice.height}px`;
    }
    // Drawn by the style sheet, so it is never part of the text of the note.
    if (label === null) delete host.dataset.number;
    else host.dataset.number = label;
    host.style.setProperty("--dl-note-label", `"${(label ?? "").replace(/["\\\n]/g, "\\$&")}"`);
    for (const box of host.parentElement?.querySelectorAll<HTMLElement>(".dl-note-slice") ?? []) {
      box.style.visibility = box.dataset.note === id && box.dataset.kind === kind ? "hidden" : "";
    }
  }

  endNoteEdit(): void {
    this.endStoryEdit();
  }

  endStoryEdit(): void {
    if (!this.editing) return;
    this.editing.host.remove();
    this.editing = null;
    this.view.dom.style.opacity = "";
    this.revision += 1;
    this.drawChrome();
  }

  private storyFor(page: PageLayout, kind: StoryKind) {
    const id = resolveStory(this.sections, page.section, kind, page.variant);
    const story = id ? this.parts.stories[id] : undefined;
    if (!id || !story) return null;
    const entry = this.stories.get(story.doc, { kind, id }, page.geometry.contentWidth, page.geometry);
    const element = this.stories.copy(entry, {
      page: formatPageNumber(page.number, this.sections[page.section]?.pageNumbers?.format),
      pages: String(this.pages.length),
    });
    return { element, height: entry.height, id };
  }

  // ---------------------------------------------------------------- page borders and line numbers

  private borderFor(page: PageLayout): HTMLElement | null {
    const { borders } = marksOf(this.sections[page.section]);
    const first = page.start.sectionPage === 1;
    if (!borders || (borders.display === "firstPage" && !first) || (borders.display === "notFirstPage" && first)) return null;
    const { geometry, bodyTop, bodyBottom } = page;
    const { settings } = this.parts;
    const around = (kind: StoryKind) => {
      const id = resolveStory(this.sections, page.section, kind, page.variant);
      return Boolean(id && this.parts.stories[id]);
    };
    return borderElement(borders, geometry, {
      left: geometry.left, right: geometry.left + geometry.contentWidth,
      top: !settings.bordersSkipHeader && around("header") ? geometry.headerTop : bodyTop,
      bottom: !settings.bordersSkipFooter && around("footer") ? geometry.height - geometry.footerBottom : bodyBottom,
    });
  }

  /** The count at the start of each page, worked out when it is needed and until the pages change. */
  private lineCounts: LineCount[] | null = null;

  private linesFrom(index: number): LineCount | null {
    if (!this.sections.some((section) => marksOf(section).numbers)) return null;
    const counts = (this.lineCounts ??= [{ count: 0, numbered: false }]);
    for (let page = counts.length; page <= index; page += 1) {
      counts.push(countLines(this.pages[page - 1], this.pages[page], this.sections, counts[page - 1]).end);
    }
    return counts[index];
  }

  private linesKey(index: number): string {
    const from = this.linesFrom(index);
    if (!from) return "";
    const { placed } = this.pages[index];
    return `${from.count}${from.numbered}${placed.map(({ box, x, y }) =>
      `,${Math.round(x)}:${Math.round(y * 4)}:${Math.round(box.h * 4)}:${box.kind === "text" ? box.lines().length : ""}${box.node.attrs.rawPPr ?? ""}`).join("")}`;
  }

  private lineNumbers(index: number): NumberedLine[] {
    const from = this.linesFrom(index);
    if (!from) return [];
    const top = this.tops[index];
    const { height } = this.pages[index].geometry;
    return countLines(this.pages[index], this.pages[index + 1], this.sections, from, (box) => {
      const element = this.elementOf(box);
      return element ? textBaselines(element).map((y) => this.toStage(y) - top).filter((y) => y > 0 && y < height) : [];
    }).lines;
  }

  /** Word has a character style for them, that is in the file once somebody uses it. */
  private numberClass(): string {
    const style = Object.values(this.parts.styles.styles).find(({ name, type }) => type === "character" && name.toLowerCase() === "line number");
    return style ? charStyleClass(style.id) : "";
  }

  /** Images and shapes, drawn by the editor's own views. */
  private drawObject(node: PmNode): HTMLElement | null {
    const view = this.view.someProp("nodeViews", (views) => views[node.type.name]);
    try {
      const drawn = view?.(node, this.view, () => undefined, [], DecorationSet.empty).dom;
      return drawn instanceof HTMLElement ? drawn : null;
    } catch {
      return null;
    }
  }

  private noteDoc(kind: NoteKind, id: string): NodeJson | undefined {
    return (kind === "footnote" ? this.parts.footnotes : this.parts.endnotes)[id];
  }
  /** The mark that goes before the text of a note, or null when its own text already has it. */
  private noteLabel(kind: NoteKind, id: string): string | null {
    return this.noteFor(kind, { id, from: 0 })?.querySelector(".dl-note-num")?.textContent ?? null;
  }
  private noteFor(kind: NoteKind, slice: { id: string; from: number }): HTMLElement | null {
    const doc = this.noteDoc(kind, slice.id);
    if (!doc) return null;
    const ref = this.noteOf.get(`${kind}|${slice.id}`);
    const context: StoryContext = { kind, id: slice.id, label: this.noteLabels[kind].get(slice.id) ?? "", custom: Boolean(ref?.custom) };
    const entry = this.stories.get(doc, context, this.noteWidth(ref));
    const element = entry.element.cloneNode(true) as HTMLElement;
    element.style.top = `${-(slice.from > 0 ? (entry.lines?.[slice.from - 1] ?? 0) : 0)}px`;
    return element;
  }

  /** Finds the notes and numbers them. Returns the blocks where a mark got another width, measured again. */
  private countNotes(): { from: number; to: number } | null {
    const refs: typeof this.noteRefs = [];
    let section = 0;
    for (const box of this.boxes) {
      if (box.notes.length || box.endnotes.length) {
        box.node.descendants((node, rel) => {
          const kind = node.type.name === "footnoteRef" ? "footnote" : node.type.name === "endnoteRef" ? "endnote" : null;
          if (kind) refs.push({ id: String(node.attrs.noteId), kind, section, custom: node.attrs.customMark as string | null, pos: box.pos + 1 + rel });
        });
      }
      if (box.sectionEnd) section = Math.min(section + 1, this.sections.length - 1);
    }
    this.noteRefs = refs;
    this.noteOf.clear();
    for (const ref of refs) this.noteOf.set(`${ref.kind}|${ref.id}`, ref);
    const endnotes = endnotesBySection(refs, this.sections, this.parts.settings.endnotes?.position === "sectEnd");
    if (endnotes.length > 1 && JSON.stringify(endnotes) !== JSON.stringify(this.endnotes)) this.endnotesMoved = true;
    this.endnotes = endnotes;
    return this.markNotes();
  }

  private markNotes(): { from: number; to: number } | null {
    const { noteRefs: refs } = this;
    const pages = new Map<string, number>();
    if (this.notesByPage) this.pages.forEach((page, index) => page.notes.forEach(({ id, from }) => from || pages.set(id, index)));
    const { labels, plain, byPage } = numberNotes(refs, this.sections, (id) => pages.get(id));
    this.notesByPage = byPage;
    const next = { footnote: new Map<string, string>(), endnote: new Map<string, string>() };
    const wanted: Wanted[] = [];
    const narrow = (label: string) => (/^\d+$/.test(label) ? "0".repeat(label.length) : label);
    const wider: number[] = [];
    refs.forEach(({ id, kind, pos }, index) => {
      const label = labels[index];
      const old = this.noteLabels[kind].get(id);
      next[kind].set(id, label);
      if (label !== plain[index]) wanted.push(markDecoration(pos, label));
      // Pages already drawn may show a number that changed.
      if (old !== undefined && old !== label) this.revision += 1;
      if (narrow(label) !== narrow(old ?? plain[index])) wider.push(this.boxAt(pos));
    });
    this.noteLabels = next;
    const { add, remove } = difference(this.set, wanted, 0, this.view.state.doc.content.size, "mark");
    if (add.length || remove.length) this.dispatch(add, remove);
    const blocks = [...new Set(wider)].filter((index) => index >= 0);
    if (!blocks.length) return null;
    for (const index of blocks) this.remeasure(index, index);
    return { from: Math.min(...blocks), to: Math.max(...blocks) + 1 };
  }

  private noteInfo(kind: NoteKind, id: string) {
    const doc = this.noteDoc(kind, id);
    const ref = this.noteOf.get(`${kind}|${id}`);
    return doc ? this.stories.note(kind, doc, id, this.noteLabels[kind].get(id) ?? "", Boolean(ref?.custom), this.noteWidth(ref)) : null;
  }
  private noteWidth(ref: NoteRef | undefined): number {
    return (this.geometries[ref?.section ?? 0] ?? this.geometries[0]).contentWidth;
  }

  private schedule(): void {
    if (this.scheduled || this.destroyed) return;
    this.scheduled = true;
    // Before the next paint, but outside the transaction that asked for it.
    queueMicrotask(() => {
      this.scheduled = false;
      if (!this.destroyed && this.view.dom.isConnected) this.run(false);
      else if (!this.destroyed) this.waitForMount();
    });
  }

  private waitForMount(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.schedule();
    }, 0);
  }

  private continueLater(): void {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.destroyed) this.run(false);
    }, 0);
  }

  private settle(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
  }

  private partsChanged(parts: DocumentParts): void {
    const old = this.parts;
    this.parts = parts;
    if (old.styles !== parts.styles) this.renderSpaces();
    if (old.styles !== parts.styles || old.numbering !== parts.numbering || !sameSettings(old.settings, parts.settings)) this.invalidate();
    else if (old.sections !== parts.sections || old.finalSectionId !== parts.finalSectionId) this.invalidate();
    else if (old.stories !== parts.stories || old.footnotes !== parts.footnotes || old.endnotes !== parts.endnotes || old.media !== parts.media) {
      this.stories.clear();
      this.revision += 1;
      this.relayPages = true;
      this.schedule();
    }
  }

  // ---------------------------------------------------------------- layout pass

  private get set(): DecorationSet {
    return this.key.getState(this.view.state)!.set;
  }

  private run(sync: boolean): void {
    if (this.running || this.destroyed || !this.view.dom.isConnected) return;
    this.running = true;
    this.stats.runs += 1;
    try {
      this.applyWebOrPages();
      if (this.mode === "web") {
        this.runWeb();
        return;
      }
      this.unscale();
      if (this.full) this.restart();
      this.slices = !sync;
      const change = this.sync();
      if (change) this.layoutFrom(change.from, change.to);
      else if (this.waitingCuts) this.finishPages(this.waitingCuts.from, this.waitingCuts.to);
      if (this.boxes.length < this.total && !this.waitingCuts) this.measureChunk(sync);
      this.rememberTable();
      this.unscaled = false;
      this.afterLayout();
    } finally {
      this.unscaled = false;
      this.measurer.leaveNatural();
      this.running = false;
    }
    if (this.complete) {
      if (!this.scheduled) this.settle();
    } else this.continueLater();
  }

  /** Pixels on screen per pixel of the document, now. */
  private get scale(): number {
    return this.unscaled ? 1 : this.zoom;
  }

  /** Zoomed coordinates carry rounding errors, so everything is measured at 100%. `applyStage` puts the zoom back. */
  private unscale(): void {
    this.unscaled = true;
    set(this.view.dom.style, "transform", "");
  }

  private runWeb(): void {
    const { set } = this;
    const remove = set.find(undefined, undefined, (spec) => spec.dl !== "static");
    if (remove.length) this.dispatch([], remove);
    this.full = false;
    this.boxes = [];
    this.total = 0;
    this.applyStage();
    this.notify();
    this.settle();
  }

  private restart(): void {
    this.full = false;
    this.dirty = null;
    this.relayPages = false;
    this.waitingCuts = null;
    this.ratio = window.devicePixelRatio || 1;
    this.boxes = [];
    this.pages = [];
    this.tops = [];
    this.exclusions = [];
    this.endnotes = [];
    this.noteRefs = [];
    this.noteLabels = { footnote: new Map(), endnote: new Map() };
    this.revision += 1;
    const remove = this.set.find(undefined, undefined, (spec) => spec.dl !== "static");
    this.collectSections();
    const add = this.uniform ? [] : this.insets();
    if (remove.length || add.length) this.dispatch(add, remove);
    this.applyStage();
  }

  /** Sections in reading order. */
  private collectSections(): void {
    const { doc } = this.view.state;
    const list: Section[] = [];
    const push = (id: string) => {
      const section = this.parts.sections[id] ?? list.at(-1) ?? Object.values(this.parts.sections)[0];
      if (section) list.push(section);
    };
    for (const { node } of flatten(doc, 0)) if (node.attrs.sectionId) push(node.attrs.sectionId as string);
    push(this.parts.finalSectionId);
    this.sections = list;
    this.geometries = list.map(pageGeometry);
    this.stageWidth = Math.ceil(Math.max(...this.geometries.map((geometry) => geometry.width)));
    this.baseWidth = this.geometries[0].columns.width;
    this.uniform = this.geometries.every((geometry) => geometry.columns.width === this.baseWidth);
  }

  private insets(): Decoration[] {
    const found: Decoration[] = [];
    let section = 0;
    for (const { node, pos } of flatten(this.view.state.doc, 0)) {
      const inset = this.baseWidth - (this.geometries[section]?.columns.width ?? this.baseWidth);
      if (inset) found.push(insetDecoration({ node, pos }, inset).make());
      if (node.attrs.sectionId) section = Math.min(section + 1, this.sections.length - 1);
    }
    return found;
  }

  private sectionIds(): string {
    return this.sections.map((section) => section.id).join();
  }

  /** Matches boxes with the document by node identity and measures what changed. */
  private sync(): { from: number; to: number } | null {
    const flat = flatten(this.view.state.doc, 0);
    const { boxes } = this;
    const measured = boxes.length;
    const wasComplete = measured === this.total;
    const delta = flat.length - this.total;
    if (this.total === 0 && measured === 0) {
      this.total = flat.length;
      return null;
    }
    let from = 0;
    while (from < measured && from < flat.length && boxes[from].node === flat[from].node) {
      moveBox(boxes[from], flat[from].pos);
      from += 1;
    }
    let tail = 0;
    while (measured - tail > from && measured - 1 - tail + delta >= from &&
      boxes[measured - 1 - tail].node === flat[measured - 1 - tail + delta]?.node) {
      moveBox(boxes[measured - 1 - tail], flat[measured - 1 - tail + delta].pos);
      tail += 1;
    }
    this.total = flat.length;
    let to = measured - tail + delta;
    if (from === measured && (wasComplete ? delta === 0 : true)) {
      const { dirty, relayPages } = this;
      this.dirty = null;
      this.relayPages = false;
      if (dirty) return this.remeasure(dirty.from, dirty.to);
      return relayPages ? { from: 0, to: measured } : null;
    }
    to = Math.max(to, from);
    const removed = boxes.slice(from, measured - tail);
    // A section that appears, goes or moves changes the frame of everything after it.
    const added = flat.slice(from, to);
    if (removed.some((box) => box.sectionEnd) || added.some(({ node }) => node.attrs.sectionId)) {
      const before = this.sectionIds();
      this.collectSections();
      if (!this.uniform || before !== this.sectionIds()) {
        this.restart();
        this.total = flat.length;
        return null;
      }
    }
    if (removed.length === 1 && added.length === 1 && !this.dirty && this.adoptTable(removed[0], added[0].node)) return null;
    if (!this.uniform) this.fixInsets(from, added);
    if (removed.some((box) => this.exclusions.some(({ affected }) => affected.includes(box)))) this.closeLines(added);
    const fresh = this.measureRange(added, from, boxes[from - 1] ?? null);
    if (removed.length === 1 && fresh.length === 1) this.measurer.inherit(fresh[0], removed[0]);
    const simple = removed.length === 1 && fresh.length === 1 && !this.dirty && this.sameLayout(removed[0], fresh[0]);
    if (simple && this.replaceInPlace(from, removed[0], fresh[0])) return null;
    for (const box of removed) box.index = -1;
    boxes.splice(from, removed.length, ...fresh);
    for (let index = from; index < boxes.length; index += 1) boxes[index].index = index;
    const after = boxes[to];
    if (after) this.refreshLead(after);
    if (from > 0) this.refreshLead(boxes[from - 1]);
    const marks = removed.concat(fresh).some((box) => box.notes.length || box.endnotes.length) ? this.countNotes() : null;
    const { dirty } = this;
    this.dirty = null;
    if (dirty) this.remeasure(Math.min(dirty.from, from), Math.max(dirty.to, to));
    return { from: Math.max(0, Math.min(from - 1, marks?.from ?? from)), to: Math.max(to, marks?.to ?? to) };
  }

  private fixInsets(index: number, added: FlatBlock[]): void {
    const section = this.sectionOf(index);
    const inset = this.baseWidth - this.geometries[section].columns.width;
    if (!added.length) return;
    const first = added[0].pos;
    const last = added.at(-1)!;
    const wanted = inset ? added.map((block) => insetDecoration(block, inset)) : [];
    const { add, remove } = difference(this.set, wanted, first, last.pos + last.node.nodeSize, "inset");
    if (add.length || remove.length) this.dispatch(add, remove);
  }

  private sectionOf(index: number): number {
    let section = 0;
    for (let at = 0; at < index; at += 1) if (this.boxes[at].sectionEnd) section += 1;
    return Math.min(section, this.sections.length - 1);
  }

  /** The same height and the same rules: the pages cannot change. */
  private sameLayout(a: Box, b: Box): boolean {
    const close = (x: number, y: number) => Math.abs(x - y) < 0.01;
    if (a.kind === "table" && b.kind === "table") {
      return a.node.attrs === b.node.attrs && close(a.h, b.h) && close(a.lead, b.lead) && !a.notes.length && !b.notes.length && !a.endnotes.length && !b.endnotes.length &&
        !a.anchors.length && !b.anchors.length && a.keepNext === b.keepNext && a.rows.length === b.rows.length &&
        a.rows.every((row, index) => {
          const other = b.rows[index];
          return close(row.top, other.top) && close(row.bottom, other.bottom) && row.keepNext === other.keepNext &&
            row.cantSplit === other.cantSplit;
        });
    }
    return a.kind === "text" && b.kind === "text" && !a.plan && !a.frame && !b.frame && a.node.attrs === b.node.attrs && a.uniform && b.uniform &&
      Math.abs(a.fit - b.fit) < 0.01 && Math.abs(a.h - b.h) < 0.01 && Math.abs(a.lead - b.lead) < 0.01 &&
      a.before === b.before && a.after === b.after && !a.notes.length && !b.notes.length && !a.endnotes.length && !b.endnotes.length &&
      !a.anchors.length && !b.anchors.length && !a.forced.length && !b.forced.length;
  }

  /**
   * Typing in a cell mostly leaves every row as tall as it was, and that can be seen with
   * the spacers on. Measuring a table that crosses pages needs them off, which makes the
   * browser lay out the whole document twice.
   */
  private adoptTable(box: Box, node: PmNode): boolean {
    if (box.kind !== "table" || box.notes.length || box.endnotes.length || box.anchors.length || !onlyTextDiffers(box.node, node)) return false;
    const { edited } = this;
    const table = this.view.nodeDOM(box.pos);
    const el = table instanceof HTMLElement ? blockElement(table) : null;
    if (!edited || edited.box !== box || !(el instanceof HTMLTableElement)) {
      this.recordTable = true;
      return false;
    }
    const same = (a: number, b: number) => Math.abs(a - b) < 0.05;
    let fits = same(el.getBoundingClientRect().height / this.scale, edited.height);
    for (let row = 0; fits && row < node.childCount; row += 1) {
      if (node.child(row) === box.node.child(row)) continue;
      fits = same(el.rows[row].getBoundingClientRect().height / this.scale, edited.rows[row]) &&
        // Where a cell is cut depends on its text.
        !this.pagesOf(box.index).some((page) => this.pages[page].breaks.some((brk) =>
          brk.box === box && brk.cells.some(({ cell, brk: inner }) => inner && cell.row === row)));
    }
    if (!fits) {
      this.recordTable = true;
      return false;
    }
    box.adopt(node);
    this.stats.fast += 1;
    return true;
  }

  private rememberTable(): void {
    if (!this.recordTable) return;
    this.recordTable = false;
    const box = this.boxes[this.boxAt(this.view.state.selection.head)];
    const el = box?.kind === "table" ? this.elementOf(box) : null;
    if (box?.kind !== "table" || !(el instanceof HTMLTableElement)) return;
    this.measurer.leaveNatural();
    const height = (target: Element) => target.getBoundingClientRect().height / this.scale;
    this.edited = { box, height: height(el), rows: Array.from(el.rows, height) };
  }

  private replaceInPlace(index: number, old: Box, fresh: Box): boolean {
    const pages = this.pagesOf(index);
    if (pages.length !== 1) return false;
    const page = this.pages[pages[0]];
    if (this.exclusions.some((exclusion) => exclusion.affected.includes(old))) return false;
    if (page.breaks.some((brk) => brk.box === old && brk.at !== "block")) return false;
    fresh.index = index;
    this.boxes[index] = fresh;
    for (const placed of page.placed) if (placed.box === old) placed.box = fresh;
    for (const brk of page.breaks) if (brk.box === old) brk.box = fresh;
    if (page.start.box === old) page.start.box = fresh;
    if (page.start.pending?.raw.box === old) page.start.pending.raw.box = fresh;
    this.stats.fast += 1;
    return true;
  }

  private markDirty(from: number, to: number): void {
    this.dirty = this.dirty ? { from: Math.min(this.dirty.from, from), to: Math.max(this.dirty.to, to) } : { from, to };
  }

  private remeasure(from: number, to: number): { from: number; to: number } {
    const end = Math.min(this.boxes.length - 1, to);
    const start = Math.max(0, from);
    if (end < start) return { from: start, to: start };
    const blocks = this.boxes.slice(start, end + 1);
    const cuts = this.exclusions.length ? blocks.map((box) => this.cutBeside(box)) : [];
    const fresh = this.measureRange(blocks, start, this.boxes[start - 1] ?? null);
    fresh.forEach((box, index) => {
      const old = blocks[index];
      const cut = cuts[index];
      if (cut !== undefined && box.kind === "text" && box.split && old.kind === "text" && old.node === box.node) {
        box.whole = { fit: old.split ? (old.whole?.fit ?? 0) : old.fit, cut };
      }
    });
    for (const box of blocks) box.index = -1;
    this.boxes.splice(start, blocks.length, ...fresh);
    if (this.boxes[end + 1]) this.refreshLead(this.boxes[end + 1]);
    return { from: start, to: end + 1 };
  }

  private refreshLead(box: Box): void {
    const el = this.elementOf(box);
    const previous = this.boxes[box.index - 1] ?? null;
    const above = previous && this.elementOf(previous);
    if (!el) return;
    const gap = this.set.find(box.pos, box.pos + 1, (spec) => (spec as LayoutSpec).top === true).some((d) => d.from === box.pos);
    const own = Math.max(box.before, previous?.after ?? 0);
    if (box.kind === "text") {
      const fresh = this.measurer.box(box.node, box.pos, el, previous && above ? { box: previous, el: above } : null, null);
      const { before, after, lead, fitLead, mark, h, fit } = fresh;
      Object.assign(box, { before, after, lead, fitLead });
      if (mark || box.mark) Object.assign(box, { mark, h, fit });
      return;
    }
    const measured = above && !gap
      ? (flowTop(el, this.scale) - flowBottom(above, this.scale)) / this.scale : undefined;
    box.lead = measured === undefined || Math.abs(measured - own) < 0.1 ? this.measurer.leadFor(own, measured) : measured;
    box.fitLead = Math.abs(box.lead - own) < 0.1 ? own : Math.round(box.lead * 4) / 4;
  }

  private measureRange(blocks: readonly { node: PmNode; pos: number }[], index: number, before: Box | null): Box[] {
    const found: Box[] = [];
    let previous: { box: Box; el: HTMLElement } | null = null;
    if (before) {
      const el = this.elementOf(before);
      if (el) previous = { box: before, el };
    }
    let near: Element | null = previous?.el ?? null;
    for (const { node, pos } of blocks) {
      const el = this.find(node, pos, near);
      if (!el) continue;
      const block = blockElement(el);
      const box: Box = this.measurer.box(node, pos, block, previous, null);
      box.index = index + found.length;
      if (box.kind === "text" && block.querySelector(".dl-tab")) this.lateObserver.observe(block);
      found.push(box);
      previous = { box, el: block };
      near = el;
    }
    this.stats.boxesMeasured += found.length;
    return found;
  }

  /** `nodeDOM` walks from the start of the document, so siblings are tried first. */
  private find(node: PmNode, pos: number, near: Element | null): HTMLElement | null {
    let next = near?.nextElementSibling as DescElement | null | undefined;
    for (let step = 0; next && step < 4; step += 1) {
      if (next.pmViewDesc?.node === node) return next;
      next = next.nextElementSibling as DescElement | null;
    }
    const dom = this.view.nodeDOM(pos);
    return dom instanceof HTMLElement ? dom : null;
  }

  private elementOf(box: Box): HTMLElement | null {
    const dom = this.view.nodeDOM(box.pos);
    return dom instanceof HTMLElement ? blockElement(dom) : null;
  }

  private measureChunk(sync: boolean): void {
    const flat = flatten(this.view.state.doc, 0);
    this.total = flat.length;
    const started = performance.now();
    let size = this.boxes.length === 0 ? FIRST_BLOCKS : 80;
    if (sync) this.reveal(flat.length);
    do {
      const from = this.boxes.length;
      const to = Math.min(flat.length, from + (sync ? flat.length : size));
      if (!sync) this.reveal(this.topLevelIndex(flat[to - 1]?.pos ?? 0) + 60);
      const fresh = this.measureRange(flat.slice(from, to), from, this.boxes[from - 1] ?? null);
      this.boxes.push(...fresh);
      if (fresh.length < to - from) {
        // Blocks without an element cannot be laid out; do not wait for them.
        this.total = this.boxes.length;
      }
      const marks = fresh.some((box) => box.notes.length || box.endnotes.length) ? this.countNotes() : null;
      this.layoutFrom(Math.max(0, Math.min(from - 1, marks?.from ?? from)), this.boxes.length);
      size = 80;
    } while (this.boxes.length < this.total && performance.now() - started < CHUNK_MS && !sync && !this.waitingCuts);
    if (this.boxes.length >= this.total) this.reveal(Infinity);
  }

  private topLevelIndex(pos: number): number {
    return this.view.state.doc.resolve(Math.min(pos, this.view.state.doc.content.size)).index(0);
  }

  /** Lets the browser lay out blocks up to `count`; the rest cost nothing until then. */
  private reveal(count: number): void {
    const { dom } = this.view;
    if (!dom.classList.contains("dl-pending")) return;
    dom.classList.remove("dl-long");
    if (count === Infinity || count >= this.view.state.doc.childCount) {
      dom.classList.remove("dl-pending");
      this.pendingStyle.remove();
      return;
    }
    if (!this.pendingStyle.isConnected) (this.stage ?? dom.parentElement)?.append(this.pendingStyle);
    this.pendingStyle.textContent =
      `.ProseMirror.dl-pending>:nth-child(n){content-visibility:visible}` +
      `.ProseMirror.dl-pending>:nth-child(n+${count}){content-visibility:hidden;contain-intrinsic-size:auto 24px}`;
  }

  private env(): LayoutEnv {
    const { ratio } = this;
    return {
      sections: this.sections,
      geometries: this.geometries,
      evenAndOdd: this.parts.settings.evenAndOddHeaders,
      storyHeight: (section, kind, variant) => this.storyHeight(section, kind, variant),
      note: (id) => this.noteInfo("footnote", id),
      endnote: (id) => this.noteInfo("endnote", id),
      sectionNotes: (section) => (section < this.sections.length - 1 ? (this.endnotes[section] ?? []) : []),
      notesBeneath: (section) => beneathText(this.sections[section]),
      noteSeparator: this.boxes.some((box) => box.notes.length || box.endnotes.length) ? this.stories.noteSeparator() : 0,
      pageGap: this.options.pageGap ?? 24,
      snap: (value) => Math.round(value * 64 * ratio) / (64 * ratio),
    };
  }

  private storyHeight(section: number, kind: StoryKind, variant: Variant): number {
    const id = resolveStory(this.sections, section, kind, variant);
    const story = id ? this.parts.stories[id] : undefined;
    return id && story ? this.stories.get(story.doc, { kind, id }, this.geometries[section].contentWidth, this.geometries[section]).height : 0;
  }

  /** Lays out again from the page before block `from`, until the pages repeat after block `to`. */
  private layoutFrom(from: number, until: number): void {
    const { boxes } = this;
    const to = this.endnotesMoved ? boxes.length : until;
    this.endnotesMoved = false;
    const env = this.env();
    const old = this.pages.filter((page) => !page.tail);
    for (const page of old) page.endnotes = null;
    let first = old.length ? Math.max(0, (this.pagesOf(from)[0] ?? this.lastPageBefore(from)) - 1) : 0;
    const usable = ({ blank, start }: PageLayout) => !blank && (start.box?.index ?? -1) >= 0;
    while (first > 0 && !usable(old[first])) first -= 1;
    const pages = old.slice(0, first);
    let start = first > 0 ? old[first].start : firstStart(boxes, env);
    if (first === 0) pages.length = 0;
    const numbers = env.evenAndOdd || env.sections.some((section) => section.type === "evenPage" || section.type === "oddPage");
    let candidate = first + 1;
    let resumedAt = -1;
    const limit = boxes.length * 4 + 2000;
    for (let count = 0; count < limit; count += 1) {
      const { page, next } = layoutPage(boxes, start, env);
      this.stats.pagesLaid += 1;
      page.x = (this.stageWidth - page.geometry.width) / 2;
      pages.push(page);
      if (!next) break;
      const index = next.box?.index ?? Infinity;
      if (index > to) {
        while (candidate < old.length && (old[candidate].start.box?.index ?? Infinity) < index) candidate += 1;
        let same = candidate;
        while (same < old.length && old[same].start.box === next.box && !sameStart(old[same].start, next, numbers)) same += 1;
        if (same < old.length && sameStart(old[same].start, next, numbers)) {
          resumedAt = pages.length;
          const shift = next.number - old[same].number;
          const tail = old.slice(same);
          tail[0].start = next;
          if (shift) {
            for (const page of tail) {
              if (page.section !== tail[0].section && this.sections[page.section].pageNumbers?.start !== undefined) break;
              page.number += shift;
              page.start.number += shift;
            }
          }
          pages.push(...tail);
          break;
        }
      }
      start = next;
    }
    const last = resumedAt < 0 ? pages.length - 1 : resumedAt - 1;
    const ending = this.endnotes.at(-1) ?? [];
    if (ending.length && boxes.length === this.total) placeEndnotes(pages, ending, env.endnote, env.noteSeparator, boxes.at(-1)?.after ?? 0, env);
    this.pages = pages;
    this.lineCounts = null;
    this.refreshTops(first);
    this.finishPages(first, last);
  }

  /** Spacers, objects and numbers of pages just laid out. In slices when some paragraph is so long that the window would stop. */
  private finishPages(from: number, to: number): void {
    const { boxes, waitingCuts: before } = this;
    const first = before ? Math.min(from, before.from) : from;
    const last = before ? this.pages.length - 1 : to;
    this.waitingCuts = null;
    if (this.slices && !this.findCuts(first, last)) {
      this.waitingCuts = { from: first, to: last };
      return;
    }
    this.applyBreaks(first, last);
    if (this.exclusions.length || boxes.some((box) => box.anchors.length || box.frame)) this.placeObjects(first, last);
    if (this.notesByPage && !this.renumbering) this.renumber();
  }

  /** Numbers that start again in each page wait for the pages, and their width can move the text. */
  private renumber(): void {
    this.renumbering = true;
    this.slices = false;
    try {
      for (let pass = 0; pass < 3; pass += 1) {
        const range = this.markNotes();
        if (!range) return;
        this.layoutFrom(range.from, range.to);
      }
    } finally {
      this.renumbering = false;
    }
  }

  private lastPageBefore(index: number): number {
    let page = this.pages.length - 1;
    while (page > 0 && (this.pages[page].start.box?.index ?? Infinity) > index) page -= 1;
    return page;
  }

  private refreshTops(from: number): void {
    const gap = this.options.pageGap ?? 24;
    this.tops.length = Math.min(this.tops.length, from);
    for (let index = this.tops.length; index < this.pages.length; index += 1) {
      this.tops[index] = index === 0 ? 0 : this.tops[index - 1] + pagePitch(this.pages[index - 1].geometry, gap);
    }
  }

  /** Indexes of the pages that show a block. */
  private pagesOf(index: number): number[] {
    const { pages } = this;
    let low = 0;
    let high = pages.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      let probe = middle;
      while (probe > low && !pages[probe].start.box) probe -= 1;
      if ((pages[probe].start.box?.index ?? Infinity) <= index) low = middle;
      else high = probe - 1 < low ? low : probe - 1;
    }
    const found: number[] = [];
    for (let page = low; page >= 0; page -= 1) {
      if (pages[page].placed.some((placed) => placed.box.index === index)) found.unshift(page);
      else if (found.length || (pages[page].start.box && pages[page].start.box!.index < index)) break;
    }
    return found;
  }

  private boxAt(pos: number): number {
    let low = 0;
    let high = this.boxes.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.boxes[middle].pos <= pos) low = middle;
      else high = middle - 1;
    }
    const box = this.boxes[low];
    return box && pos >= box.pos && pos <= box.pos + box.node.nodeSize ? low : -1;
  }

  // ---------------------------------------------------------------- decorations

  private lineGaps(from: number, to: number): LineGap[] {
    return this.set.find(from, to, (spec) => (spec as LayoutSpec).lineGap !== undefined)
      .filter((decoration) => decoration.from >= from && decoration.to <= to)
      .map((decoration) => ({ pos: decoration.to, gap: specOf(decoration).lineGap!, manual: !specOf(decoration).key.startsWith("line|") }));
  }

  /** The pages with every piece of the blocks in them. */
  private wholeBlocks(first: number, last: number): [from: number, to: number] {
    const { pages } = this;
    let from = first;
    let to = last;
    const continues = (page: PageLayout | undefined) => Boolean(page && (page.blank || page.start.text || page.start.row));
    while (from > 0 && continues(pages[from])) from -= 1;
    while (to + 1 < pages.length && continues(pages[to + 1])) to += 1;
    return [from, to];
  }

  /** Reads where the pages start in the text, until the time is over. Nothing changes on screen, so what it found stays good. */
  private findCuts(first: number, last: number): boolean {
    const [from, to] = this.wholeBlocks(first, last);
    let end = 0;
    for (let index = from; index <= to; index += 1) {
      for (const { at, box, line } of this.pages[index].breaks) {
        if (at !== "line" || box.kind !== "text") continue;
        if (end && performance.now() > end) return false;
        box.lineStart(line!);
        // The first one also lays out the paragraph.
        end ||= performance.now() + CUTS_MS;
      }
    }
    return true;
  }

  private applyBreaks(first: number, last: number): void {
    const { pages } = this;
    const [from, to] = this.wholeBlocks(first, last);
    const wanted: Wanted[] = [];
    let start = Infinity;
    let end = 0;
    const pieces = new Map<Box, { page: number; y: number; bottom: number }[]>();
    const breaks: { brk: Break; page: number }[] = [];
    const left = this.baseLeft();
    for (let index = from; index <= to; index += 1) {
      const page = pages[index];
      const shift = page.x + page.geometry.left - left;
      for (const placed of page.placed) {
        start = Math.min(start, placed.box.pos);
        end = Math.max(end, placed.box.pos + placed.box.node.nodeSize);
        const piece = { page: index, y: placed.y, bottom: placed.bottom };
        const list = pieces.get(placed.box);
        if (list) list.push(piece);
        else {
          pieces.set(placed.box, [piece]);
          columnDecoration(placed.box, placed.x + shift, wanted);
          this.fitColumn(placed, page, wanted);
        }
      }
      for (const brk of page.breaks) breaks.push({ brk, page: index });
    }
    if (start === Infinity) return;
    // Moving to another column is relative to where the block already is.
    breaks.forEach(({ brk, page }, index) => {
      const next = breaks[index + 1]?.brk;
      let until: number | null = null;
      if (next && next.box === brk.box) {
        if (next.at === "line" && brk.box.kind === "text") until = brk.box.pos + 1 + brk.box.lineStart(next.line!);
        else if (next.at === "row") until = next.row!;
      }
      const base = pages[pieces.get(brk.box)?.[0].page ?? page].placed.find((placed) => placed.box === brk.box)?.x ?? 0;
      const own = brk.at === "block" ? brk : { ...brk, shift: { dx: brk.shift.dx - base, dy: brk.shift.dy } };
      breakDecorations(own, wanted, until, own.at === "line" ? this.overhang(own, pages[page - own.pagesBack]) : 0);
    });
    for (const [box, list] of pieces) {
      if (list.length < 2 || (box.kind === "text" ? !box.painted : box.kind !== "table")) continue;
      const bands = this.bands(box, list);
      if (bands) clipDecoration(box, bands, wanted);
    }
    const merged = mergeWanted(wanted);
    let { add, remove } = difference(this.set, merged, start, end, "gap");
    if (this.view.composing) {
      // Changing the DOM around the caret would cancel the composition.
      const { $head } = this.view.state.selection;
      const [low, high] = [$head.start(), $head.end()];
      const away = (decoration: Decoration) => decoration.to < low || decoration.from > high || decoration.to - decoration.from > high - low;
      add = add.filter(away);
      remove = remove.filter(away);
    }
    if (add.length || remove.length) this.dispatch(add, remove);
  }

  /** Line where a block is cut by the end of a page that an object beside it reaches. */
  private cutBeside(box: Box): number | undefined {
    if (box.kind !== "text") return undefined;
    for (const page of this.pagesOf(box.index)) {
      const brk = this.pages[page].breaks.find((item) => item.box === box && item.at === "line" && item.forced === undefined);
      if (brk) return this.overhang(brk, this.pages[page - brk.pagesBack]) > 0 ? brk.line : undefined;
    }
    return undefined;
  }

  /** How far an object beside a paragraph goes below its last line in the page. */
  private overhang({ box, oldBottom }: Break, page: PageLayout | undefined): number {
    let most = 0;
    for (const { side, host, below } of this.exclusions) {
      if (side === "both") continue;
      const now = page?.placed.find((item) => item.box.pos === host.box.pos);
      if (now && now.box.index <= box.index) most = Math.max(most, now.y + below - oldBottom);
    }
    return most;
  }

  /** Holds a paragraph to its column, where columns differ. */
  private fitColumn({ box, y }: PlacedBox, page: PageLayout, wanted: Wanted[]): void {
    if (box.kind !== "text" || !box.plan) return;
    const region = page.regions.findLast((item) => item.columns.unequal && item.top <= y + 0.5);
    const { flow, lines, widths } = box.plan;
    if (!region || !widths.length) return;
    const width = Math.max(...widths);
    if (region.columns.width - width > 0.05) wanted.push(narrowDecoration(box, region.columns.width - width));
    const el = flow && widths.some((item) => width - item > 0.5) ? this.elementOf(box) : null;
    if (el) flowDecorations(flow!, lines, { base: box.pos + 1, width: width - flow!.insets, ...textCss(el), kind: "gap" }, wanted);
  }

  private bands(box: Box, pieces: { page: number; y: number; bottom: number }[]): [number, number][] | null {
    const { pages, tops } = this;
    if (new Set(pieces.map((piece) => piece.page)).size < pieces.length) return null;
    const origin = tops[pieces[0].page] + pieces[0].y;
    return pieces.map((piece, index): [number, number] => {
      const brk = pages[piece.page].breaks.find((item) => item.box === box && item.at !== "block");
      const top = index === 0 ? -4 : tops[piece.page] + (brk?.y ?? piece.y) - origin - 0.5;
      const bottom = tops[piece.page] + piece.bottom - origin + (index === pieces.length - 1 ? 4 : 0.5);
      return [top, bottom];
    });
  }

  private baseLeft(): number {
    const geometry = this.geometries[0];
    return (this.stageWidth - geometry.width) / 2 + geometry.left;
  }

  private dispatch(add: Decoration[], remove: Decoration[]): void {
    this.stats.dispatches += 1;
    this.edited = null;
    const tr = this.view.state.tr.setMeta(this.key, { add, remove } satisfies LayoutMeta).setMeta("addToHistory", false);
    this.view.dispatch(tr);
  }

  // ---------------------------------------------------------------- floating objects

  private placeObjects(first: number, last: number): void {
    let from = first;
    let to = last;
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      const changed = this.placeOnce(from, to);
      if (!changed || pass === MAX_PASSES - 1) return;
      if (changed.moved) this.closeLines(this.boxes.slice(changed.from, changed.to + 1));
      const range = this.remeasure(changed.from, changed.to);
      const before = this.pages.length;
      this.layoutPagesOnly(range.from, range.to);
      from = Math.max(0, Math.min(from, (this.pagesOf(range.from)[0] ?? 1) - 1));
      to = Math.min(this.pages.length - 1, Math.max(to, before - 1));
    }
  }

  /** Takes away the spaces inside paragraphs: they are where lines ended before the text beside an object changed. */
  private closeLines(blocks: readonly { pos: number; node: PmNode }[]): void {
    const stale = blocks.flatMap(({ pos, node }) => (node.isTextblock
      ? this.set.find(pos, pos + node.nodeSize, (spec) => (spec as LayoutSpec).key?.startsWith("line|")).filter((item) => item.from > pos && item.to < pos + node.nodeSize)
      : []));
    if (stale.length) this.dispatch([], stale);
  }

  private layoutPagesOnly(from: number, to: number): void {
    const anchored = this.placeObjects;
    this.slices = false;
    // Objects are placed by the loop that called us.
    this.placeObjects = () => {};
    try {
      this.layoutFrom(Math.max(0, from), to);
    } finally {
      this.placeObjects = anchored;
    }
  }

  private placeOnce(from: number, to: number): { from: number; to: number; moved: boolean } | null {
    this.measurer.leaveNatural();
    const anchors: Wanted[] = [];
    const found: (Exclusion & { id: string })[] = [];
    /** Objects with text at both sides, and the float to use when that cannot be. */
    const both: { exclusion: Exclusion & { id: string }; page: PageLayout; other: () => Exclusion | null; width: number; outline?: [number, number][] }[] = [];
    let start = Infinity;
    let end = 0;
    const origin = this.view.dom.getBoundingClientRect();
    const zoom = this.scale;
    for (let index = from; index <= to && index < this.pages.length; index += 1) {
      const page = this.pages[index];
      for (const placed of page.placed) {
        const { box } = placed;
        start = Math.min(start, box.pos);
        end = Math.max(end, box.pos + box.node.nodeSize);
        if (box.frame) this.placeFrame(page, placed, anchors, found);
        if (!box.anchors.length) continue;
        if (this.pagesOf(box.index)[0] !== index) continue;
        for (const rel of box.anchors) {
          const pos = box.pos + rel;
          const node = this.view.state.doc.nodeAt(pos);
          const dom = this.view.nodeDOM(pos);
          const floating = node && floatingOf(node);
          if (!floating || !(dom instanceof HTMLElement)) continue;
          const { anchor } = floating;
          const host = dom.closest("p") ?? dom.parentElement!;
          const rect = host.getBoundingClientRect();
          const hostLeft = (rect.left - origin.left) / zoom;
          const hostTop = (rect.top - origin.top) / zoom;
          const column = columnArea(page, placed);
          const top = this.tops[index];
          const paragraph = { left: hostLeft - page.x, top: hostTop - top };
          const cell = dom.closest("td");
          const area = objectArea(anchor, floating, page, cell ? { left: paragraph.left, width: rect.width / zoom } : column, paragraph);
          const style = `--dl-ax:${fix(area.left + page.x - hostLeft)}px;--dl-ay:${fix(area.top + top - hostTop)}px` +
            (node.type.name === "rawInline" ? `;width:${fix(floating.width)}px;height:${fix(floating.height)}px;max-width:none` : "");
          const key = `anchor|${style}`;
          anchors.push({
            from: pos, to: pos + node.nodeSize, key,
            make: () => Decoration.node(pos, pos + node.nodeSize, { style }, { dl: "anchor", key } satisfies LayoutSpec),
          });
          if (cell) continue;
          const blocks = page.placed.filter((item) => item.x === placed.x && !item.box.frame);
          const exclude = (side?: ReturnType<typeof wrapSide>) => exclusionFor(anchor, area, column, blocks, (host) => this.floatTop(host, page), side);
          const exclusion = exclude(wrapSide(node));
          if (exclusion?.side === "both") {
            const outline = /^(?:tight|through)$/.test(anchor.wrap) ? wrapOutline(node) : null;
            both.push({
              exclusion: { ...exclusion, id: "" }, page, other: () => exclude(), width: column.width,
              outline: outline?.map(([x, y]) => [area.left - column.left + x * floating.width, area.top + y * floating.height]),
            });
          }
          else if (exclusion) found.push({ ...exclusion, id: `${pos}|${exclusion.host.box.pos}|${exclusion.key}` });
        }
      }
    }
    if (start === Infinity) return null;
    const wraps: Wanted[] = [];
    for (const [index, { exclusion, page, other, width, outline }] of both.entries()) {
      const shared = (item: Exclusion) => item.affected.some((box) => exclusion.affected.includes(box));
      const alone = !found.some(shared) && !both.some((item, at) => at !== index && shared(item.exclusion));
      const wrap = alone ? this.wrapBoth(exclusion, page, width, outline) : null;
      const used = wrap ? exclusion : other();
      if (wrap) wraps.push(...wrap);
      if (used) found.push({ ...used, id: used.key });
    }
    const inRange = (exclusion: Exclusion) => exclusion.host.box.index < 0 || (exclusion.host.box.pos >= start && exclusion.host.box.pos < end);
    const old = this.exclusions.filter(inRange);
    const id = (exclusion: Exclusion) => `${exclusion.host.box.pos}|${exclusion.key}`;
    const oldIds = new Set(old.map(id));
    const newIds = new Set(found.map(id));
    const changed = [...old.filter((exclusion) => !newIds.has(id(exclusion))), ...found.filter((exclusion) => !oldIds.has(id(exclusion)))];
    this.exclusions = [...this.exclusions.filter((exclusion) => !inRange(exclusion)), ...found];
    const widgets: Wanted[] = found.filter((exclusion) => exclusion.side !== "both").map((exclusion) => {
      const { pos } = exclusion.host.box;
      const key = `exclusion|${exclusion.key}`;
      return {
        from: pos, to: pos, key,
        make: () => Decoration.widget(pos, () => exclusionElement(exclusion), { side: -1, key, dl: "exclusion", ignoreSelection: true } as LayoutSpec & { side: number }),
      };
    });
    const a = difference(this.set, anchors, start, end, "anchor");
    const b = difference(this.set, widgets, start, end, "exclusion");
    const c = difference(this.set, wraps, start, end, "wrap");
    const add = [...a.add, ...b.add, ...c.add];
    const remove = [...a.remove, ...b.remove, ...c.remove];
    if (add.length || remove.length) this.dispatch(add, remove);
    // A block just edited is not the one the object was next to before.
    const touched = [...b.add, ...b.remove, ...c.add, ...c.remove].map((decoration) => this.boxAt(decoration.from));
    // Beside an object, a cut changes how much text goes in the lines after it.
    const recut = found.filter((exclusion) => exclusion.side !== "both").flatMap((exclusion) => exclusion.affected.filter((box) =>
      box.index >= 0 && box.kind === "text" && box.split !== (this.cutBeside(box) !== undefined) && (!box.split || this.pagesOf(box.index).length < 2)));
    if (!changed.length && !b.add.length && !b.remove.length && !c.add.length && !c.remove.length && !recut.length) return null;
    const indexes = [...[...changed, ...found].flatMap((exclusion) => exclusion.affected.map((box) => box.index)), ...touched, ...recut.map((box) => box.index)]
      .filter((index) => index >= 0);
    return indexes.length ? { from: Math.min(...indexes), to: Math.max(...indexes), moved: changed.length > 0 } : null;
  }

  /** Lines at both sides of an object. Null when some block beside it has none that can be worked out. */
  private wrapBoth({ affected, taken }: Exclusion, page: PageLayout, width: number, outline?: [number, number][]): Wanted[] | null {
    const wanted: Wanted[] = [];
    const x = (outline ?? []).map((point) => point[0]);
    /** Distances to the text, kept along the outline. */
    const before = outline ? Math.min(...x) - taken!.left : 0;
    const after = outline ? taken!.right - Math.max(...x) : 0;
    const takenAt = (top: number, bottom: number) => {
      if (bottom <= taken!.top + 0.01 || top >= taken!.bottom - 0.01) return null;
      const span = outline ? outlineSpan(outline, top, bottom) : taken!;
      return span && { left: span.left - before, right: span.right + after };
    };
    /** What the blocks above have grown. */
    let moved = 0;
    for (const box of affected) {
      const placed = page.placed.find((item) => item.box === box)!;
      const top = placed.y + moved;
      if (top >= taken!.bottom) break;
      const el = this.elementOf(box);
      if (box.kind !== "text" || !box.uniform || box.plan || !el) return null;
      if (!box.node.content.size) continue;
      const css = textCss(el);
      const flow = this.measurer.flowOf(box.node, box.pos, el);
      if (!flow) return null;
      const resumed = page.start.box === box ? (page.start.text?.line ?? 0) : 0;
      const first = top + (resumed ? 0 : box.padTop) - resumed * box.line;
      const room = width - flow.insets;
      const inset = this.contentLeft(el);
      const beside = (line: number) => (line < resumed ? null : takenAt(first + line * box.line, first + (line + 1) * box.line));
      const lines = flow.lines((line) => {
        const span = beside(line);
        return slotsAround(room, span ? [{ left: span.left - inset, right: span.right - inset }] : [], MIN_STRIP);
      });
      if (!lines) return null;
      moved += (lines.length - Math.round((box.fit - box.padTop) / box.line)) * box.line;
      if (lines.some((_, line) => beside(line))) flowDecorations(flow, lines, { base: box.pos + 1, width: room, ...css, kind: "wrap" }, wanted);
    }
    return wanted;
  }

  /** From the left of the column to the text of a paragraph. */
  private contentLeft(el: HTMLElement): number {
    const style = getComputedStyle(el);
    return px(style.marginLeft) + px(style.borderLeftWidth) + px(style.paddingLeft);
  }

  /** A frame of one or more paragraphs, seen from the first one. */
  private placeFrame(page: PageLayout, placed: PlacedBox, anchors: Wanted[], found: (Exclusion & { id: string })[]): void {
    const frame = placed.box.frame!;
    const at = page.placed.indexOf(placed);
    const { key } = frame;
    if (!frame.dropLines && page.placed[at - 1]?.box.frame?.key === key) return;
    const parts: { box: Box; el: HTMLElement; y: number }[] = [];
    let next = at;
    let height = 0;
    let width = 0;
    for (; page.placed[next]?.box.frame?.key === key && (next === at || !frame.dropLines); next += 1) {
      const { box } = page.placed[next];
      const el = this.elementOf(box);
      if (!el) return;
      parts.push({ box, el, y: height });
      width = Math.max(width, el.getBoundingClientRect().width / this.scale);
      height += el.scrollHeight;
    }
    const column = columnArea(page, placed);
    const paragraph = { left: column.left, top: placed.y };
    let area = objectArea(frame.anchor, { width, height: Math.max(height, (frame.height ?? 0) * PX_PER_TWIP) }, page, column, paragraph);
    let shift = 0;
    const follower = page.placed[next];
    if (frame.dropLines) {
      // The letter stands on the line it reaches down to.
      const text = follower?.box.kind === "text" ? this.elementOf(follower.box) : null;
      const line = text ? Number.parseFloat(getComputedStyle(text).lineHeight) : 0;
      const letter = firstBaseline(parts[0].el);
      const words = text && firstBaseline(text);
      if (line && letter && words) {
        const wanted = follower.y + (words.y - text.getBoundingClientRect().top) + (frame.dropLines - 1) * line;
        const now = placed.y + letter.y - parts[0].el.getBoundingClientRect().top;
        shift = wanted - now;
        area = { ...area, top: follower.y, bottom: follower.y + frame.dropLines * line - 1 };
      }
      if (frame.anchor.wrap === "none") area = { ...area, left: area.left - width, right: area.left };
    }
    for (const { box, y } of parts) {
      const style = `--dl-ax:${fix(area.left - column.left)}px;--dl-ay:${fix(frame.dropLines ? shift : area.top + y - placed.y)}px` +
        (frame.width ? `;--dl-fw:${fix(frame.width * PX_PER_TWIP)}px` : "");
      const id = `anchor|${style}`;
      const end = box.pos + box.node.nodeSize;
      anchors.push({ from: box.pos, to: end, key: id, make: () => Decoration.node(box.pos, end, { style }, { dl: "anchor", key: id } satisfies LayoutSpec) });
    }
    const blocks = page.placed.filter((item) => item.x === placed.x && !item.box.frame);
    const exclusion = exclusionFor(frame.anchor, area, column, blocks, (host) => this.floatTop(host, page));
    if (exclusion) found.push({ ...exclusion, id: `${placed.box.pos}|${exclusion.host.box.pos}|${exclusion.key}` });
  }

  /** Where a float before a block starts, in its page: right after the margin of the block above. */
  private floatTop(host: { box: Box; y: number }, page: PageLayout): number {
    const brk = page.breaks.find((item) => item.box === host.box && item.at === "block");
    const previous = this.boxes[host.box.index - 1];
    const margin = brk ? brk.gap : previous ? host.box.lead : host.box.before;
    return host.y - margin + (previous?.after ?? 0);
  }

  // ---------------------------------------------------------------- stage and chrome

  private rootClass(): string {
    const names = [...this.view.dom.classList].filter((name) =>
      !/^(?:ProseMirror|ProseMirror-focused|dl-pending|dl-long|dl-natural|dl-far|resize-cursor)$/.test(name));
    return names.join(" ");
  }

  private renderSpaces(): void {
    const scope = this.rootClass().split(" ").find((name) => name.startsWith("dl-scope-")) ?? "ProseMirror";
    if (!this.spaceStyle.isConnected) document.head.append(this.spaceStyle);
    this.spaceStyle.textContent = spaceCss(this.parts, scope, measureSpace) + tableCss(this.parts, scope, window.devicePixelRatio || 1);
  }

  private attachHost(): HTMLElement {
    const stage = this.stage ?? this.view.dom.parentElement!;
    if (this.host.parentElement !== stage) stage.append(this.host);
    this.host.style.width = `${Math.max(this.stageWidth, 100)}px`;
    return this.host;
  }

  /** Text drawn here looks as in the document. */
  private copyHost(): HTMLElement {
    const host = this.attachHost();
    let room = host.querySelector<HTMLElement>(":scope > .dl-copies");
    if (!room) host.append((room = document.createElement("div")));
    room.className = `${this.rootClass()} dl-copies`;
    return room;
  }

  private applyWebOrPages(): void {
    const stage = this.view.dom.parentElement!;
    if (this.stage !== stage) {
      this.stage = stage;
      stage.classList.add("dl-stage");
    }
    if (this.chrome.under.parentElement !== stage) stage.insertBefore(this.chrome.under, this.view.dom);
    if (this.chrome.over.parentElement !== stage) this.view.dom.after(this.chrome.over);
    stage.classList.toggle("dl-web", this.mode === "web");
    const scroller = this.findScroller();
    if (scroller && scroller !== this.scroller) {
      this.scroller?.removeEventListener("scroll", this.onScroll);
      this.scroller = scroller;
      const target: EventTarget = scroller === document.scrollingElement ? document : scroller;
      target.addEventListener("scroll", this.onScroll, { passive: true });
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(this.onScroll);
      this.resizeObserver.observe(scroller);
    }
  }

  private findScroller(): HTMLElement | null {
    if (this.options.scroller) return this.options.scroller();
    for (let el = this.view.dom.parentElement; el; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    }
    return document.scrollingElement as HTMLElement | null;
  }

  private applyStage(): void {
    const { stage } = this;
    const { dom } = this.view;
    if (!stage) return;
    const transform = this.scale === 1 ? "" : `scale(${this.scale})`;
    if (this.mode === "web") {
      const width = this.options.webWidth ?? 760;
      stage.style.width = `${width * this.zoom}px`;
      stage.style.height = "";
      Object.assign(dom.style, { width: `${width}px`, padding: "24px 0", minHeight: "", transform });
      // A transform does not change the room an element takes.
      dom.style.marginBottom = "";
      if (this.zoom !== 1) dom.style.marginBottom = `${dom.offsetHeight * (this.zoom - 1)}px`;
      return;
    }
    dom.style.marginBottom = "";
    if (!this.geometries.length) return;
    const last = this.pages.length - 1;
    const height = last >= 0 ? this.tops[last] + this.pages[last].geometry.height : this.geometries[0].height;
    const top = this.pages[0]?.bodyTop ?? this.env().snap(this.geometries[0].top);
    const left = this.baseLeft();
    set(stage.style, "width", `${this.stageWidth * this.zoom}px`);
    set(stage.style, "height", `${Math.ceil(height) * this.zoom}px`);
    set(dom.style, "width", `${this.stageWidth}px`);
    set(dom.style, "padding", `${top}px ${this.stageWidth - left - this.baseWidth}px 0px ${left}px`);
    set(dom.style, "minHeight", `${Math.ceil(height)}px`);
    set(dom.style, "transform", transform);
    const layers = this.zoom === 1 ? "" : `scale(${this.zoom})`;
    for (const layer of [this.chrome.under, this.chrome.over]) set(layer.style, "transform", layers);
  }

  private afterLayout(): void {
    this.lineCounts = null;
    this.applyStage();
    this.drawChrome();
    this.notify();
    if (this.scrollAfter) {
      this.scrollAfter = false;
      const { view } = this;
      const scroller = this.findScroller();
      if (scroller && view.hasFocus()) {
        const caret = view.coordsAtPos(view.state.selection.head);
        const frame = scroller === document.scrollingElement
          ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
        if (caret.bottom > frame.bottom - 5) scroller.scrollTop += caret.bottom - frame.bottom + 40;
        else if (caret.top < frame.top + 5) scroller.scrollTop -= frame.top - caret.top + 40;
      }
    }
  }

  private toStage(clientY: number): number {
    return (clientY - this.view.dom.getBoundingClientRect().top) / this.scale;
  }
  private stageOffset(): number {
    const scroller = this.scroller ?? this.findScroller();
    if (!scroller || !this.stage) return 0;
    const frame = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
    return this.stage.getBoundingClientRect().top - frame + (scroller === document.scrollingElement ? 0 : scroller.scrollTop) +
      (scroller === document.scrollingElement ? scroller.scrollTop : 0);
  }
  private scrollAnchor(): number {
    return this.scroller ? (this.scroller.scrollTop - this.stageOffset()) / this.zoom : 0;
  }

  private viewport(): { top: number; bottom: number } {
    const scroller = this.scroller ?? this.findScroller();
    const frame = !scroller || scroller === document.scrollingElement
      ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    return { top: this.toStage(frame.top), bottom: this.toStage(frame.bottom) };
  }

  private pageAtY(y: number): number {
    let low = 0;
    let high = this.tops.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.tops[middle] <= y) low = middle;
      else high = middle - 1;
    }
    return Math.max(0, low);
  }

  private currentPage(): number {
    if (this.mode === "web" || !this.pages.length) return 1;
    const { top, bottom } = this.viewport();
    return this.pageAtY((top + bottom) / 2) + 1;
  }

  private visibleRange(include?: number): [number, number] {
    const { top, bottom } = this.viewport();
    const margin = bottom - top;
    const from = this.pageAtY(top - margin / 2);
    const to = this.pageAtY(bottom + margin / 2);
    return include === undefined ? [from, to] : [Math.min(from, include), Math.max(to, include)];
  }

  private drawChrome(): void {
    if (this.mode === "web" || !this.pages.length || !this.view.dom.isConnected) return;
    const busy = (index: number) => this.editing?.page === index;
    this.chrome.show(...this.visibleRange(), busy, this.zoom);
    this.placeNoteEditor();
    this.hideFar();
    this.notify();
  }

  private notify(): void {
    if (!this.options.onChange) return;
    const { info } = this;
    const key = JSON.stringify(info);
    if (key === this.lastInfo) return;
    this.lastInfo = key;
    this.options.onChange(info);
  }

  // ---------------------------------------------------------------- printing

  /** Element with one fixed box per page. The caller puts it in the page and removes it. */
  buildPrint(): HTMLElement {
    if (this.mode === "web") throw new Error("Printing needs the page view");
    this.flush();
    return buildPrint({
      pages: this.pages,
      pageTop: (index) => this.tops[index],
      root: this.view.dom,
      scale: this.zoom,
      element: (box) => this.elementOf(box),
      overlay: (page, index) => this.chrome.draw(page, index, this.zoom),
      behind: (overlay) => this.chrome.behind(overlay),
    });
  }

  schemaOf(): Schema {
    return this.view.state.schema;
  }

  /** For tests: everything the layout decided, comparable between runs. */
  signature(): string[] {
    const signature = this.pages.map((page) => JSON.stringify([
      page.number, page.section, page.variant, page.blank,
      page.placed.map((placed) => [placed.box.index, Math.round(placed.x), Math.round(placed.y * 4) / 4]),
      page.breaks.map((brk) => [brk.at, brk.line, brk.row, Math.round(brk.gap * 4) / 4]),
      page.notes.map((slice) => [slice.id, slice.from, slice.to]),
      endnotesOf(page).flatMap(({ slices }) => slices.map((slice) => [slice.id, slice.from, slice.to, Math.round(slice.y * 4) / 4])),
    ]));
    return signature;
  }

  /** For tests: where the text really is against where the layout says it is. */
  audit(): { worst: number; at: number } {
    let worst = 0;
    let at = -1;
    const seen = new Set<Box>();
    this.pages.forEach((page, index) => {
      for (const placed of page.placed) {
        if (seen.has(placed.box)) continue;
        seen.add(placed.box);
        const el = this.elementOf(placed.box);
        if (!el) continue;
        const off = Math.abs(this.toStage(flowTop(el, this.scale)) - this.tops[index] - placed.y);
        if (off > worst) {
          worst = off;
          at = placed.box.index;
        }
      }
    });
    return { worst, at };
  }
}

const px = (value: string) => Number.parseFloat(value) || 0;

function textCss(el: HTMLElement): FlowStyle {
  const { textAlign, wordSpacing } = getComputedStyle(el);
  return { align: textAlign, space: px(wordSpacing) };
}

const fix = (value: number) => Math.round(value * 100) / 100;

function set(style: CSSStyleDeclaration, name: "width" | "height" | "padding" | "minHeight" | "transform", value: string): void {
  if (style[name] !== value) style[name] = value;
}

/** Two breaks can ask for the same class on the same cell. */
function mergeWanted(wanted: Wanted[]): Wanted[] {
  const seen = new Set<string>();
  return wanted.filter((item) => {
    const key = `${item.from}|${item.to}|${item.key}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export { storyVariant };
