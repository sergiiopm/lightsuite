/**
 * Editing headers, footers and notes. A small editor of its own opens over the page. What
 * is typed reaches the document after a pause, and the whole visit is one undo step there.
 */
import { Editor, Extension } from "@tiptap/core";
import { DOMSerializer, type Node as PmNode } from "@tiptap/pm/model";
import { Plugin, type EditorState, type Transaction } from "@tiptap/pm/state";
import { drawingOf, objectName, onOpenEmbedded } from "@/app/drawings";
import { lockNotice } from "@/app/locked";
import { contentRevision, editEquation, pasting, refresh, resolveMedia, updateView, type OpenDocument } from "@/app/session";
import { PartStep, createDoclightEditorOptions, getParts, setPart, type PartPath } from "@/editor/core";
import { currentAuthor, getSettings } from "@/features/settings/store";
import { fillFields, getLayout, resolveStory, type StoryEditRequest, type StoryKind, type Variant } from "@/layout";
import type { NodeJson, Section } from "@/model/document";

const PAUSE = 500;
type NoteKind = "footnote" | "endnote";

/** Sections in the order of the document. */
function sectionsInOrder(state: EditorState): Section[] {
  const { sections, finalSectionId } = getParts(state);
  const found: Section[] = [];
  state.doc.descendants((node: PmNode) => {
    const id = node.attrs.sectionId as string | null | undefined;
    if (id && sections[id]) found.push(sections[id]);
    return !node.isTextblock;
  });
  if (sections[finalSectionId]) found.push(sections[finalSectionId]);
  return found;
}

/** The same description a double click on the page gives. */
function requestFor(target: OpenDocument, page: number, kind: StoryKind): StoryEditRequest | null {
  const layout = getLayout(target.editor.view);
  const info = layout?.pageInfo(page);
  if (!layout || !info) return null;
  const { state } = target.editor;
  const { settings } = getParts(state);
  const sections = sectionsInOrder(state);
  const index = sections.findIndex((section) => section.id === info.sectionId);
  const section = sections[index];
  if (!section) return null;
  const first = page === 1 || layout.pageInfo(page - 1)?.sectionId !== section.id;
  const number = Number.parseInt(info.label, 10) || page;
  const variant: Variant = section.titlePage && first ? "first" : settings.evenAndOddHeaders && number % 2 === 0 ? "even" : "default";
  return {
    page, kind, variant, sectionId: section.id, event: null, storyId: resolveStory(sections, index, kind, variant),
    inherited: !section[kind === "header" ? "headers" : "footers"][variant],
  };
}

const slot = (kind: StoryKind) => (kind === "header" ? "headers" : "footers");

/** Gives the section a header or footer of its own, empty or copied from the one it shows. */
function createStory(target: OpenDocument, request: StoryEditRequest): string {
  const { state, view } = target.editor;
  const parts = getParts(state);
  let number = 1;
  while (parts.stories[`story${number}`]) number += 1;
  const id = `story${number}`;
  const styles = Object.values(parts.styles.styles);
  const styleId = styles.find((style) => style.type === "paragraph" && style.name.toLowerCase() === request.kind)?.id ?? null;
  const shown = request.storyId ? parts.stories[request.storyId]?.doc : null;
  const section = parts.sections[request.sectionId];
  const tr = state.tr;
  setPart(state, tr, ["stories", id], { kind: request.kind, doc: shown ? structuredClone(shown) : { type: "doc", content: [{ type: "paragraph", attrs: { styleId } }] } });
  setPart(state, tr, ["sections", section.id], { ...section, [slot(request.kind)]: { ...section[slot(request.kind)], [request.variant]: id }, dirty: true });
  view.dispatch(tr);
  return id;
}

/** Page numbers show the page that is being edited, and not what was stored in the file. */
function pageFields(target: OpenDocument, page: number): Extension {
  const value = (kind: string) => {
    if (kind === "numPages") return String(target.layout.pageCount);
    return kind === "page" ? getLayout(target.editor.view)?.pageInfo(page)?.label ?? null : null;
  };
  return Extension.create({
    name: "pageFields",
    // Before the drawing of the core, which asks in order.
    priority: 1000,
    addProseMirrorPlugins: () => [new Plugin({
      props: {
        nodeViews: {
          field(node, view) {
            const text = value(node.attrs.kind as string);
            const { dom, contentDOM } = DOMSerializer.renderSpec(document, node.type.spec.toDOM!(node)) as { dom: HTMLElement; contentDOM?: HTMLElement };
            if (text === null) return { dom, contentDOM };
            // One piece, with the format of the first letter of the result.
            const first = node.firstChild;
            const content = view.state.schema.text(text, first?.marks);
            dom.append(DOMSerializer.fromSchema(view.state.schema).serializeNode(content));
            dom.contentEditable = "false";
            return { dom };
          },
        },
      },
    })],
  });
}

function open(target: OpenDocument, kind: StoryKind | NoteKind, id: string, path: PartPath, host: HTMLElement, request: StoryEditRequest | null, event?: MouseEvent | null): void {
  const outer = target.editor;
  const parts = getParts(outer.state);
  const body = path.reduce<unknown>((value, key) => (value as Record<string, unknown>)?.[key], parts) as NodeJson;
  const locks = lockNotice(target.key);
  const { extensions, ...rest } = createDoclightEditorOptions(body, {
    parts, documentId: target.id, inStory: true,
    author: () => currentAuthor().name,
    autoCorrect: () => getSettings().autoCorrect,
    resolveMedia: (mediaId) => resolveMedia(target, mediaId),
    resolveDrawing: (source, host) => {
      const values = request && getLayout(outer.view)?.pageValues(request.page);
      if (values) host.addEventListener("load", () => fillFields(host, values));
      return drawingOf(target, source, host);
    },
    objectName,
    onOpenEmbedded,
    onLocked: () => locks.refused(editor),
    onEditEquation: editEquation,
    ...pasting(target),
  });
  let steps: PartStep[] = [];
  let saved: PmNode | null = null;
  let timer = 0;
  let previous: Transaction | null = null;
  let left: EditorState | null = null;

  const commit = () => {
    clearTimeout(timer);
    timer = 0;
    const { doc } = editor.state;
    if (outer.isDestroyed || (doc === saved && !steps.length)) return;
    const { state } = outer;
    const tr = state.tr;
    for (const step of steps) setPart(state, tr, step.path, step.value);
    if (doc !== saved && !doc.eq(saved!)) setPart(state, tr, path, doc.toJSON());
    steps = [];
    saved = doc;
    if (!tr.steps.length) return;
    tr.setMeta("skipTracking", true);
    // Joins the previous one, unless something else happened in between.
    if (previous && left === state) tr.setMeta("appendedTransaction", previous);
    previous ??= tr;
    outer.view.dispatch(tr);
    left = outer.state;
  };

  const editor = new Editor({
    element: host, ...rest, extensions: request ? [...extensions, pageFields(target, request.page)] : extensions,
    onTransaction: ({ transaction }) => {
      for (const step of transaction.steps) if (step instanceof PartStep) steps.push(step);
      if (transaction.steps.length) {
        // The tab says so at once, and the text arrives a moment later.
        updateView(target, { dirty: true });
        clearTimeout(timer);
        timer = window.setTimeout(commit, PAUSE);
      }
      locks.moved(editor);
      refresh(transaction.docChanged);
    },
  });
  saved = editor.state.doc;

  const outside = (pointer: PointerEvent) => {
    const at = pointer.target as Element;
    if (host.contains(at) || !outer.view.dom.closest(".scroll")?.contains(at) || at.closest(".scroll") === at) return;
    target.story?.close();
  };
  const escape = (key: KeyboardEvent) => {
    // ProseMirror always marks Escape as handled, so `defaultPrevented` says nothing here.
    if (key.key !== "Escape") return;
    key.preventDefault();
    key.stopPropagation();
    target.story?.close();
    outer.view.focus();
  };
  host.addEventListener("keydown", escape);
  target.element.addEventListener("pointerdown", outside, true);

  target.story = {
    kind, editor, request, id,
    commit,
    close() {
      if (target.story?.editor !== editor) return;
      commit();
      target.story = null;
      contentRevision.set((value) => value + 1);
      host.removeEventListener("keydown", escape);
      target.element.removeEventListener("pointerdown", outside, true);
      editor.destroy();
      if (!outer.isDestroyed) getLayout(outer.view)?.endStoryEdit();
      refresh();
    },
  };
  contentRevision.set((value) => value + 1);
  editor.view.focus();
  const at = event && editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (at) editor.commands.setTextSelection(at.pos);
  else editor.commands.setTextSelection(editor.state.doc.content.size);
  refresh();
}

/** Opens the header or footer of a page, and creates it when there is none. */
export function editStory(target: OpenDocument, request: StoryEditRequest): void {
  target.story?.close();
  const id = request.storyId ?? createStory(target, request);
  const layout = getLayout(target.editor.view);
  layout?.flush();
  const host = layout?.beginStoryEdit(request.page, request.kind);
  if (host) open(target, request.kind, id, ["stories", id, "doc"], host, { ...request, storyId: id, inherited: request.inherited && Boolean(request.storyId) }, request.event);
}

export function editStoryOf(target: OpenDocument, kind: StoryKind, page = target.layout.currentPage): void {
  target.story?.close();
  const request = requestFor(target, page, kind);
  if (request) editStory(target, request);
}

export function editNote(target: OpenDocument, note: { kind: NoteKind; id: string; event?: MouseEvent }): void {
  target.story?.close();
  const store = note.kind === "footnote" ? "footnotes" : "endnotes";
  if (!getParts(target.editor.state)[store][note.id]) return;
  const layout = getLayout(target.editor.view);
  const host = layout?.beginNoteEdit(note.kind, note.id);
  if (!host) return;
  host.scrollIntoView({ block: "nearest" });
  open(target, note.kind, note.id, [store, note.id], host, null, note.event);
}

/** Gives the section its own copy, so what follows no longer changes the previous sections. */
export function unlinkStory(target: OpenDocument): void {
  const request = target.story?.request;
  if (!request) return;
  target.story!.close();
  createStory(target, request);
  editStoryOf(target, request.kind, request.page);
}

/** "Different first page" and "different odd and even", from the bar of the header. */
export function toggleVariant(target: OpenDocument, which: "first" | "even"): void {
  const request = target.story?.request;
  target.story?.close();
  const { state, view } = target.editor;
  const { sections, settings, finalSectionId } = getParts(state);
  const tr = state.tr;
  if (which === "even") setPart(state, tr, ["settings", "evenAndOddHeaders"], !settings.evenAndOddHeaders);
  else {
    const section = sections[request?.sectionId ?? finalSectionId];
    setPart(state, tr, ["sections", section.id], { ...section, titlePage: !section.titlePage, dirty: true });
  }
  view.dispatch(tr);
  if (request) editStoryOf(target, request.kind, request.page);
}
