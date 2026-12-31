/**
 * The open documents. Each one has its own editor and its own element, created outside
 * React: changing tabs moves nothing in the page and typing renders no component.
 */
import { Editor, Extension } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { backend, type DocxContent, type OpenedFile, type TextContent, type TextEncoding, type LineEnding } from "@/app/backend";
import { contentOf } from "@/app/content";
import { drawingOf, objectName, onOpenEmbedded } from "@/app/drawings";
import "@/app/locales/files";
import { t } from "@/app/i18n";
import { lockNotice } from "@/app/locked";
import { notify } from "@/app/messages";
import { keepPagePlace } from "@/app/page-room";
import { prefs } from "@/app/prefs";
import { createStore, sameShape } from "@/app/store";
import {
  SOURCE_MEDIA, blocksToMarkdown, blocksToText, createDoclightEditorOptions, createParts, getParts, markdownToDocument, textToDocument, type ClipboardOptions,
} from "@/editor/core";
import { currentAuthor, getSettings } from "@/features/settings/store";
import { getLayout, pagination, type LayoutInfo, type StoryEditRequest } from "@/layout";
import type { DocumentParts, MediaInfo, NodeJson, PreservedFeature } from "@/model/document";

export type Format = OpenedFile["format"];

/** What the interface shows of a document. Replaced, never changed. */
export interface DocumentView {
  key: string;
  /** Without extension for .docx; with it for the others, as in the tab. */
  title: string;
  format: Format;
  path: string | null;
  access: OpenedFile["access"];
  dirty: boolean;
  saving: boolean;
  /** Another program changed or removed the file. */
  external: "changed" | "removed" | null;
}

/** Editor of a header, a footer or a note, open over the document. */
export interface StoryEditor {
  kind: "header" | "footer" | "footnote" | "endnote";
  editor: Editor;
  request: StoryEditRequest | null;
  id: string;
  /** Passes to the document what is only in this editor so far. */
  commit(): void;
  close(): void;
}

export interface OpenDocument {
  readonly key: string;
  /** Changes when a text document becomes a .docx. */
  id: string;
  readonly editor: Editor;
  /** Scrolls. In the page while the document is open. */
  readonly element: HTMLElement;
  view: DocumentView;
  text: { encoding: TextEncoding; eol: LineEnding } | null;
  preserved: PreservedFeature[];
  layout: LayoutInfo;
  story: StoryEditor | null;
  /** Never touched and never saved: opening a file takes its place. */
  readonly untouched: boolean;
  /** What the file has. Null for work that no file has had. */
  readonly saved: Version | null;
  /** It has had something to save. */
  readonly touched: boolean;
  content(): DocxContent;
  textContent(format?: "md" | "txt"): TextContent;
  /** The current content is what the file has. */
  markSaved(state?: EditorState): void;
  /** Recovered work differs from the file from the start. */
  markDirty(): void;
  destroy(): void;
}

export interface Version {
  doc: PmNode;
  parts: DocumentParts;
}

/** What a document that comes from another window knows, and its file does not. */
export interface Arrival {
  body: NodeJson;
  parts: DocumentParts;
  touched: boolean;
  /** Gives the editor the rest, and says what the file has. */
  settle(editor: Editor): Version | null;
}

export const documents = createStore<{ list: DocumentView[]; active: string | null }>({ list: [], active: null });
/** Grows after each change of the active document has been painted. */
const revision = createStore(0);
/** Grows at once, for the few things that cannot wait. */
export const contentRevision = createStore(0);
const open = new Map<string, OpenDocument>();

export const getDocument = (key: string | null | undefined): OpenDocument | undefined => (key ? open.get(key) : undefined);
export const activeDocument = (): OpenDocument | undefined => getDocument(documents.get().active);
export const allDocuments = (): OpenDocument[] => documents.get().list.map((view) => open.get(view.key)!);
export const documentOf = (editor: Editor): OpenDocument | undefined =>
  [...open.values()].find((item) => item.editor === editor || item.story?.editor === editor);
/** The editor commands act on: the header or note being edited, or the document. */
export const activeEditor = (): Editor | undefined => {
  const current = activeDocument();
  return current?.story?.editor ?? current?.editor;
};

export function updateView(target: OpenDocument, patch: Partial<DocumentView>): void {
  if (!Object.entries(patch).some(([key, value]) => target.view[key as keyof DocumentView] !== value)) return;
  target.view = { ...target.view, ...patch };
  documents.set((value) => ({ ...value, list: value.list.map((view) => (view.key === target.key ? target.view : view)) }));
}

/** Grows when the document has been still for a moment, for what walks all of it. */
const quiet = createStore(0);
const PAUSE = 160;
const LONGEST_PAUSE = 1000;
let pause = 0;
let movingSince = 0;
function soonQuiet(): void {
  const now = performance.now();
  if (!pause) movingSince = now;
  clearTimeout(pause);
  pause = window.setTimeout(() => {
    pause = 0;
    requestIdleCallback(() => quiet.set((value) => value + 1), { timeout: 300 });
  }, Math.max(0, Math.min(PAUSE, movingSince + LONGEST_PAUSE - now)));
}

let scheduled = false;
let idle = 0;
const channel = new MessageChannel();
const announce = () => {
  scheduled = false;
  cancelIdleCallback(idle);
  idle = 0;
  revision.set((value) => value + 1);
};
channel.port1.onmessage = announce;
/**
 * After the next paint, once per frame, so the interface adds nothing to the time of a key press.
 * While typing it also waits for a free moment, to leave the next key its place.
 */
export function refresh(typing = false): void {
  soonQuiet();
  if (scheduled) return;
  if (typing) {
    idle ||= requestIdleCallback(announce, { timeout: 120 });
    return;
  }
  scheduled = true;
  if (document.visibilityState === "hidden") channel.port2.postMessage(0);
  else requestAnimationFrame(() => channel.port2.postMessage(0));
}
/** Calls after each change or movement in the active document, without drawing anything in React. */
export const onRefresh = revision.subscribe;

/**
 * Something about the active document. It is read again after each change, and the
 * component renders only when the result differs.
 */
export function useActive<T>(select: (document: OpenDocument, editor: Editor) => T, fallback: T, equal: (a: T, b: T) => boolean = sameShape, when = revision): T {
  const last = useRef<{ value: T } | null>(null);
  const seen = useRef<unknown[]>([]);
  const subscribe = useCallback((listener: () => void) => {
    const stop = [when.subscribe(listener), documents.subscribe(listener)];
    return () => stop.forEach((end) => end());
  }, []);
  return useSyncExternalStore(subscribe, () => {
    const current = activeDocument();
    const editor = activeEditor();
    const stamp = [when.get(), documents.get(), current, editor, select];
    if (last.current && stamp.every((item, index) => item === seen.current[index])) return last.current.value;
    seen.current = stamp;
    const value = current && editor ? select(current, editor) : fallback;
    if (!last.current || !equal(last.current.value, value)) last.current = { value };
    return last.current.value;
  });
}

/** Calls when the document has been still for a moment. */
export const onQuiet = quiet.subscribe;
/** The same for what reads the whole document: it waits for a pause in the typing. */
export const useQuiet = <T,>(select: (document: OpenDocument, editor: Editor) => T, fallback: T): T => useActive(select, fallback, sameShape, quiet);

const extension = /\.(docx|docm|dotx|dotm)$/i;
export const titleOf = (name: string): string => name.replace(extension, "");

let nextKey = 1;

export interface MountOptions {
  title: string;
  onEditStory?(document: OpenDocument, request: StoryEditRequest): void;
  onOpenNote?(document: OpenDocument, note: { kind: "footnote" | "endnote"; id: string; event?: MouseEvent }): void;
  onEditEquation?(): void;
  onOpenLink?(document: OpenDocument, link: { href: string | null; anchor: string | null }): void;
}

/** The equation is selected in the editor of the text or of the header. */
export const editEquation = (): void => hooks.onEditEquation?.();

/** Where the documents live. The canvas component gives it. */
let mount: HTMLElement | null = null;
export function setMount(element: HTMLElement | null): void {
  mount = element;
  if (mount) for (const item of open.values()) mount.append(item.element);
}

let hooks: Omit<MountOptions, "title"> = {};
export const setDocumentHooks = (next: Omit<MountOptions, "title">): void => void (hooks = next);

export const resolveMedia = (target: Pick<OpenDocument, "id">, mediaId: string): string | null => {
  if (!mediaId.startsWith(SOURCE_MEDIA)) return backend.mediaUrl(target.id, mediaId);
  const source = mediaId.slice(SOURCE_MEDIA.length);
  if (/^data:image\//i.test(source)) return source;
  // Opening a document must not tell anyone: images from the network are not fetched.
  return /^[a-z][a-z\d+.-]+:/i.test(source) ? null : backend.relativeImageUrl(target.id, source);
};

/** What the text of a document, or of its headers and notes, needs to take what is pasted. */
export function pasting(target: OpenDocument): Pick<ClipboardOptions, "addMedia" | "copyParts" | "onCopied" | "onNotPasted" | "onCommentsNotPasted"> {
  const addMedia = async (image: Blob): Promise<MediaInfo> => backend.addMedia(target.id, new Uint8Array(await image.arrayBuffer()));
  return {
    ...(target.view.format === "docx" && { addMedia }),
    copyParts: async (ids, from) => {
      if (!ids.every((id) => id.startsWith(SOURCE_MEDIA))) return backend.copyParts(from, target.id, ids);
      // The images of a text file are next to it or inside it, also when it is in another window.
      return Promise.all(ids.map(async (id) => {
        const url = resolveMedia({ id: from }, id);
        return url ? addMedia(await (await fetch(url)).blob()).catch(() => null) : null;
      }));
    },
    onCopied: () => void backend.holdCopied(target.id).catch(() => undefined),
    onNotPasted: (count) => notify({ document: target.key, tag: "paste", lasting: true, text: t("files.notPasted", { count }) }),
    onCommentsNotPasted: (count) => notify({ document: target.key, tag: "pasteComments", lasting: true, text: t("files.commentsNotPasted", { count }) }),
  };
}

function contentIn(file: OpenedFile): DocxContent {
  if (file.format === "docx") return file;
  const { content, parts } = file.format === "md" ? markdownToDocument(file.text, createParts()) : textToDocument(file.text, createParts());
  return { body: { type: "doc", content }, parts };
}

export function addDocument(file: OpenedFile, options: { title: string; replace?: string; index?: number; arrival?: Arrival }): OpenDocument {
  const key = `doc-${nextKey++}`;
  const { arrival } = options;
  const { body, parts } = arrival ?? contentIn(file);

  const element = document.createElement("div");
  element.className = "scroll";
  element.dataset.document = key;
  const inner = document.createElement("div");
  inner.className = "scroll-inner";
  const holder = document.createElement("div");
  inner.append(holder);
  element.append(inner);
  // Measured from the first moment, so it has to be in the page.
  (mount ?? document.body).append(element);

  let savedDoc: PmNode | null = null;
  let savedParts: DocumentParts | null = null;
  let partsSeen: { parts: DocumentParts; same: boolean } | null = null;
  let everDirty = false;
  const target: OpenDocument = {
    key, id: file.id, element, editor: null as unknown as Editor, story: null,
    text: file.format === "docx" ? null : { encoding: file.encoding, eol: file.eol },
    preserved: file.format === "docx" ? file.preserved : [],
    layout: { mode: prefs.get().view, zoom: 1, complete: false, pageCount: 1, currentPage: 1, warnings: [] },
    view: {
      key, title: options.title, format: file.format, path: file.path, access: file.access, dirty: false, saving: false, external: null,
    },
    get untouched() {
      return !everDirty && !target.view.path;
    },
    get saved() {
      return savedDoc && savedParts && { doc: savedDoc, parts: savedParts };
    },
    get touched() {
      return everDirty;
    },
    content: () => contentOf(editor),
    textContent(format = file.format === "txt" ? "txt" : "md") {
      const { body: { content = [] }, parts: current } = target.content();
      const text = format === "md" ? blocksToMarkdown(content, current) : blocksToText(content, current);
      return { text, encoding: target.text?.encoding ?? "utf-8", eol: target.text?.eol ?? "crlf" };
    },
    markSaved(state = editor.state) {
      savedDoc = state.doc;
      savedParts = getParts(state);
      partsSeen = null;
      check();
    },
    markDirty() {
      savedDoc = null;
      check();
    },
    destroy() {
      target.story?.close();
      release();
      editor.destroy();
      element.remove();
    },
  };

  const samePart = (parts: DocumentParts) => {
    if (partsSeen?.parts !== parts) {
      partsSeen = {
        parts,
        same: Boolean(savedParts) && (Object.keys(parts) as (keyof DocumentParts)[]).every((name) => sameShape(parts[name], savedParts![name])),
      };
    }
    return partsSeen.same;
  };
  const check = () => {
    const { doc } = editor.state;
    const parts = getParts(editor.state);
    // Unchanged paragraphs are the same objects, so this costs one comparison per paragraph.
    const dirty = !savedDoc || (doc !== savedDoc && !doc.eq(savedDoc)) || (parts !== savedParts && !samePart(parts));
    if (dirty) everDirty = true;
    updateView(target, { dirty });
  };

  const locks = lockNotice(key);
  const { extensions, ...rest } = createDoclightEditorOptions(body, {
    parts, documentId: file.id,
    author: () => currentAuthor().name,
    autoCorrect: () => getSettings().autoCorrect,
    resolveMedia: (id) => resolveMedia(target, id),
    resolveDrawing: (source, host) => drawingOf(target, source, host),
    objectName,
    onOpenEmbedded,
    ...pasting(target),
    onLocked: () => locks.refused(editor),
    onEditEquation: editEquation,
    onOpenLink: (link) => hooks.onOpenLink?.(target, link),
    onOpenNote: (note) => hooks.onOpenNote?.(target, note),
  });
  const pages = Extension.create({
    name: "pages",
    addProseMirrorPlugins: () => [pagination({
      scroller: () => element,
      zoom: prefs.get().zoom,
      mode: prefs.get().view,
      pageGap: 22,
      onChange: (info) => {
        target.layout = info;
        if (documents.get().active === key) refresh();
      },
      onEditStory: (request) => hooks.onEditStory?.(target, request),
      onNoteClick: (note) => hooks.onOpenNote?.(target, note),
    })],
  });
  const editor = new Editor({
    element: holder, ...rest, extensions: [...extensions, pages],
    onTransaction: ({ transaction }) => {
      if (transaction.docChanged || transaction.steps.length) {
        check();
        if (documents.get().active === key) contentRevision.set((value) => value + 1);
      }
      locks.moved(editor);
      if (documents.get().active === key) refresh(transaction.docChanged);
    },
  });
  (target as { editor: Editor }).editor = editor;
  const release = keepPagePlace(element, holder);
  open.set(key, target);
  savedDoc = editor.state.doc;
  savedParts = getParts(editor.state);
  if (arrival) {
    const version = arrival.settle(editor);
    [savedDoc, savedParts, partsSeen, everDirty] = [version?.doc ?? null, version?.parts ?? null, null, arrival.touched];
    check();
  } else if (file.recovered) target.markDirty();

  documents.set(({ list, active }) => {
    const next = [...list];
    const at = options.replace ? next.findIndex((view) => view.key === options.replace) : -1;
    if (at >= 0) next.splice(at, 1, target.view);
    else {
      const after = next.findIndex((view) => view.key === active);
      next.splice(options.index ?? (after < 0 ? next.length : after + 1), 0, target.view);
    }
    return { list: next, active: key };
  });
  if (options.replace) dispose(options.replace);
  showActive();
  return target;
}

function dispose(key: string): void {
  const target = open.get(key);
  if (!target) return;
  open.delete(key);
  target.destroy();
  void backend.close(target.id).catch(() => undefined);
}

/** Hidden documents keep their size, so their pages stay laid out. */
function showActive(): void {
  const { active } = documents.get();
  for (const item of open.values()) {
    const shown = item.key === active;
    item.element.classList.toggle("is-hidden", !shown);
    item.element.inert = !shown;
  }
  const current = activeDocument();
  if (current) {
    getLayout(current.editor.view)?.setMode(prefs.get().view);
    getLayout(current.editor.view)?.setZoom(prefs.get().zoom);
  }
  refresh();
}

export function activate(key: string, focus = true): void {
  if (!open.has(key)) return;
  documents.set((value) => (value.active === key ? value : { ...value, active: key }));
  showActive();
  if (focus) activeEditor()?.view.focus();
}

function takeOut(key: string): void {
  documents.set(({ list, active }) => {
    const at = list.findIndex((view) => view.key === key);
    const next = list.filter((view) => view.key !== key);
    return { list: next, active: active === key ? (next[Math.min(at, next.length - 1)]?.key ?? null) : active };
  });
}

/** Without asking. See `closeDocument` in files.ts for the one that does. */
export function removeDocument(key: string): void {
  takeOut(key);
  dispose(key);
  showActive();
}

/**
 * Takes a document out of the window without closing it, because it goes to another one. Until it is there `putBack`
 * leaves it as it was, and `forget` ends what it had here.
 */
export function setAside(target: OpenDocument): { putBack(): void; forget(): void } {
  const { key, element } = target;
  const at = documents.get().list.findIndex((view) => view.key === key);
  takeOut(key);
  open.delete(key);
  element.classList.add("is-hidden");
  element.inert = true;
  showActive();
  return {
    putBack() {
      open.set(key, target);
      documents.set(({ list }) => ({ list: list.toSpliced(at, 0, target.view), active: key }));
      showActive();
    },
    forget: () => target.destroy(),
  };
}

export function moveDocument(key: string, to: number): void {
  documents.set((value) => {
    const list = value.list.filter((view) => view.key !== key);
    list.splice(to, 0, value.list.find((view) => view.key === key)!);
    return { ...value, list };
  });
}

prefs.subscribe(() => {
  const current = activeDocument();
  if (!current) return;
  const layout = getLayout(current.editor.view);
  layout?.setMode(prefs.get().view);
  layout?.setZoom(prefs.get().zoom);
  refresh();
});
