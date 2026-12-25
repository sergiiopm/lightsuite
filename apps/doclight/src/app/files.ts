/** Opening, saving, closing and recovering documents. Nothing here discards work without asking. */
import "@/app/locales/common";
import "@/app/locales/files";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { backend, describeError, type DocxContent, type DocxFile, type OpenedFile, type Recovery, type SavedFile, type SaveOptions } from "@/app/backend";
import { BackendError } from "@/app/backend.error";
import { withoutSources } from "@/app/content";
import { confirmFonts, prepareFonts } from "@/app/fonts";
import { holdKeys } from "@/app/hold";
import { formatDate, t, translate } from "@/app/i18n";
import { mediaIds, withMedia } from "@/app/media";
import { ask, askAbout, dismissTag, notify } from "@/app/messages";
import {
  activate, activeDocument, addDocument, allDocuments, contentRevision, documentOf, documents, getDocument, removeDocument, resolveMedia,
  titleOf, updateView, type OpenDocument,
} from "@/app/session";
import { SOURCE_MEDIA, insertImage, run, setPart } from "@/editor/core";
import { getLayout, printPages } from "@/layout";
import type { MediaInfo } from "@/model/document";

const nameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const codeOf = (error: unknown) => (error instanceof BackendError ? error.code : "unknown");

// ---------------------------------------------------------------- opening

/** The usual reasons talk about saving a copy, which is no help with a file that has not been opened. */
function whyNotOpened(error: unknown): string {
  const code = codeOf(error);
  return code === "inUse" ? t("files.openInUse") : code === "accessDenied" ? t("files.openDenied") : describeError(error);
}

const byId = (id: string | undefined) => allDocuments().find((item) => item.id === id);

function untitled(): string {
  const used = new Set(documents.get().list.map((view) => view.title));
  let number = 1;
  while (used.has(t("files.untitled", { number }))) number += 1;
  return t("files.untitled", { number });
}

function show(file: OpenedFile, title = file.name ? titleOf(file.name) : untitled(), replace?: string): OpenDocument {
  const current = activeDocument();
  const target = addDocument(file, { title, replace: replace ?? (current?.untouched ? current.key : undefined) });
  const { key } = target;
  if (file.access !== "write") {
    notify({
      document: key, tag: "access", lasting: true, text: t(file.access === "inUse" ? "files.inUse" : "files.readOnly"),
      actions: [{ label: t("files.saveAs"), run: () => void saveAs(target) }],
    });
  }
  const kept = target.preserved.filter((feature) => !["columns", "contentControl", "pageBorder"].includes(feature.kind) && feature.count > 0)
    .map((feature) => translate(`files.${feature.kind}`, { count: feature.count }));
  const controls = target.preserved.find((feature) => feature.kind === "contentControl")?.count ?? 0;
  const border = target.preserved.some((feature) => feature.kind === "pageBorder");
  const list = kept.length > 1 ? `${kept.slice(0, -1).join(", ")}${t("files.and")}${kept.at(-1)}` : kept[0];
  const text = [list && t("files.preserved", { features: list }), controls && t("files.controls", { count: controls }), border && t("files.pageBorder")].filter(Boolean).join(" ");
  if (text) notify({ document: key, tag: "preserved", lasting: true, text });
  target.editor.view.focus();
  return target;
}

/** The file of an open document in its place, with the cursor where it was. */
function showAgain(target: OpenDocument, file: OpenedFile): OpenDocument {
  const { scrollTop } = target.element;
  const at = target.editor.state.selection.from;
  const next = show(file, undefined, target.key);
  next.editor.commands.setTextSelection(Math.min(at, next.editor.state.doc.content.size));
  next.element.scrollTop = scrollTop;
  return next;
}

/** With its fonts on the page, so that it is drawn once. */
async function withFonts(reading: Promise<OpenedFile>): Promise<OpenedFile> {
  const file = await reading;
  if (file.format === "docx") await prepareFonts(file);
  return file;
}

/** An empty document always ready, so the first letter after Ctrl+N already goes to the new one. */
let spare: DocxFile | null = null;
function prepareSpare(): void {
  if (!spare) requestIdleCallback(() => void backend.newDocx().then((file) => {
    if (spare) void backend.close(file.id);
    else spare = file;
  }, () => undefined), { timeout: 500 });
}

export async function newDocument(): Promise<void> {
  const ready = spare;
  spare = null;
  prepareSpare();
  if (ready) return void addDocument(ready, { title: untitled() }).editor.view.focus();
  const release = holdKeys();
  let arrived = false;
  try {
    const file = await backend.newDocx();
    // Unlike a file, a second empty document is what was asked for.
    addDocument(file, { title: untitled() }).editor.view.focus();
    arrived = true;
  } catch (error) {
    notify({ tone: "error", text: describeError(error) });
  } finally {
    release(arrived);
  }
}

/** One after another, in the order given. */
export async function openPaths(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    try {
      show(await withFonts(backend.open(path)));
    } catch (error) {
      const already = error instanceof BackendError && error.code === "alreadyOpen" ? byId(error.documentId) : undefined;
      if (already) activate(already.key);
      else {
        notify({ tone: "error", text: t("files.openFailed", { name: nameOf(path), reason: whyNotOpened(error) }) });
        if (codeOf(error) === "notFound") void backend.forgetRecent(path);
      }
    }
  }
}

export async function openWithDialog(): Promise<void> {
  await openPaths(await backend.pickOpen({ multiple: true }));
}

/**
 * A package for documents made from an open one. It starts from the file, which has what the editor does not
 * know, and `adopt` gives a content the images of the open document, also those that are not in the file yet.
 * `lost` counts the images of a text file that could not be read, as those of the web. Their text stays.
 */
export async function packageFrom(source?: OpenDocument): Promise<{ file: DocxFile; lost: number; adopt(content: DocxContent): DocxContent }> {
  const file = source?.view.path && source.view.format === "docx"
    ? await backend.open(source.view.path, { asTemplate: true }) : await backend.newDocx();
  if (file.format !== "docx") throw new BackendError("unsupportedFormat");
  if (!source) return { file, lost: 0, adopt: (content) => content };
  try {
    const { moved, lost } = await copyMedia(source, file);
    return { file, lost, adopt: (content) => (lost ? withoutSources(withMedia(content, moved)) : withMedia(content, moved)) };
  } catch (error) {
    void backend.close(file.id);
    throw error;
  }
}

function tellLost(target: OpenDocument, lost: number): void {
  if (lost) notify({ document: target.key, lasting: true, text: t("files.imagesLost", { count: lost }) });
}

/** An unsaved document made by the app: a template or the result of a mail merge. */
export async function openContent(title: string, content: DocxContent, source?: OpenDocument): Promise<OpenDocument> {
  const { file, lost, adopt } = await packageFrom(source);
  const target = addDocument({ ...file, ...adopt(content), preserved: [], recovered: true }, { title });
  tellLost(target, lost);
  return target;
}

// ---------------------------------------------------------------- saving

/** Brings the images shown in a document to another package. `moved` has those with another id there. */
async function copyMedia(from: OpenDocument, to: DocxFile): Promise<{ moved: Map<string, MediaInfo>; lost: number }> {
  const moved = new Map<string, MediaInfo>();
  let lost = 0;
  const read = async (url: string) => {
    const answer = await fetch(url);
    if (!answer.ok) throw new BackendError("missingImage");
    return new Uint8Array(await answer.arrayBuffer());
  };
  for (const id of mediaIds(from.content())) {
    const url = resolveMedia(from, id);
    if (id.startsWith(SOURCE_MEDIA)) {
      const bytes = url && await read(url).catch(() => null);
      const info = bytes && await backend.addMedia(to.id, bytes).catch(() => null);
      if (info) moved.set(id, info);
      else lost += 1;
      continue;
    }
    const bytes = url && await read(url).catch(() => null);
    if (!bytes) {
      // The file itself came with an image it does not have. It stays as it was.
      if (to.parts.media[id]) continue;
      throw new BackendError("missingImage", id);
    }
    // The same id can be another image in the file, if something else was inserted or saved meanwhile.
    const there = to.parts.media[id] && await read(backend.mediaUrl(to.id, id)).catch(() => null);
    if (there && there.length === bytes.length && there.every((byte, index) => byte === bytes[index])) continue;
    moved.set(id, await backend.addMedia(to.id, bytes));
  }
  return { moved, lost };
}

const extensionOf = (path: string) => /\.(\w+)$/.exec(path)?.[1].toLowerCase() ?? "";
const formatOf = (path: string) => (/^(md|markdown)$/.test(extensionOf(path)) ? "md" : extensionOf(path) === "txt" ? "txt" : "docx");

async function write(target: OpenDocument, path: string, options: SaveOptions & { utf8?: boolean }): Promise<boolean> {
  target.story?.commit();
  const { state } = target.editor;
  let saved: SavedFile;
  if (target.view.format === "docx") saved = await backend.saveDocx(target.id, path, target.content(), options);
  else {
    const content = target.textContent();
    if (options.utf8) {
      content.encoding = "utf-8";
      target.text = { ...target.text!, encoding: "utf-8" };
    }
    saved = await backend.saveText(target.id, path, content, options);
  }
  // What was typed while it was being written is still unsaved.
  target.markSaved(state);
  updateView(target, { path: saved.path, title: titleOf(saved.name), access: "write", external: null });
  dismissTag("access", target.key);
  dismissTag("external", target.key);
  dismissTag("recovered", target.key);
  return true;
}

const writing = new Map<string, Promise<boolean>>();
/** One write at a time for each document. */
function queue(target: OpenDocument, work: () => Promise<boolean>): Promise<boolean> {
  const before = writing.get(target.key) ?? Promise.resolve(true);
  const next = before.catch(() => false).then(async () => {
    updateView(target, { saving: true });
    try {
      return await work();
    } finally {
      updateView(target, { saving: false });
    }
  });
  writing.set(target.key, next);
  void next.finally(() => { if (writing.get(target.key) === next) writing.delete(target.key); }).catch(() => undefined);
  return next;
}

/** Resolves to whether the document ended up saved. */
async function saveTo(target: OpenDocument, path: string, options: SaveOptions & { utf8?: boolean } = {}): Promise<boolean> {
  try {
    return await queue(target, () => write(target, path, options));
  } catch (error) {
    const code = codeOf(error);
    const name = nameOf(path);
    if (code === "changedOnDisk") {
      const answer = await ask({
        title: t("files.changedTitle", { name }), text: t("files.changedText"), cancel: "cancel",
        choices: [
          { value: "cancel", label: t("common.cancel") }, { value: "overwrite", label: t("files.overwrite"), variant: "danger" },
          { value: "copy", label: t("files.saveAs"), variant: "primary" },
        ],
      });
      if (answer === "overwrite") return saveTo(target, path, { ...options, overwrite: true });
      return answer === "copy" && saveAs(target);
    }
    if (code === "notEncodable") {
      const answer = await ask({
        title: t("files.saveFailedTitle", { name }), text: describeError(error), cancel: "cancel",
        choices: [{ value: "cancel", label: t("common.cancel") }, { value: "utf8", label: t("files.utf8"), variant: "primary" }],
      });
      return answer === "utf8" && saveTo(target, path, { ...options, utf8: true });
    }
    if (["inUse", "readOnly", "accessDenied", "notFound", "diskFull"].includes(code)) {
      const answer = await ask({
        title: t("files.saveFailedTitle", { name }), text: describeError(error), cancel: "cancel",
        choices: [{ value: "cancel", label: t("common.cancel") }, { value: "copy", label: t("files.saveAs"), variant: "primary" }],
      });
      return answer === "copy" && saveAs(target);
    }
    notify({ tone: "error", document: target.key, tag: "save", text: t("files.saveFailed", { name, reason: describeError(error) }) });
    return false;
  }
}

export async function save(target = activeDocument()): Promise<boolean> {
  if (!target) return false;
  return target.view.path ? saveTo(target, target.view.path) : saveAs(target);
}

export async function saveAs(target = activeDocument()): Promise<boolean> {
  if (!target) return false;
  target.story?.commit();
  const { view } = target;
  const path = await backend.pickSave({ suggested: view.path ?? (view.format === "docx" ? `${view.title}.docx` : view.title) });
  if (!path) return false;
  const format = formatOf(path);
  if (format === view.format) return saveTo(target, path);
  if (format !== "docx") {
    // Text formats lose formatting, so this is a copy: the document and its file stay as they are.
    try {
      const { name, path: written } = await backend.exportText(path, target.textContent(format));
      notify({ document: target.key, text: t("files.exported", { name }), actions: [{ label: t("files.show"), run: () => void backend.showInFolder(written) }] });
    } catch (error) {
      notify({ tone: "error", text: t("files.saveFailed", { name: nameOf(path), reason: describeError(error) }) });
    }
    return false;
  }
  // A text document becomes a .docx, with its images inside. What is typed meanwhile goes to it.
  const release = holdKeys();
  try {
    const { file, lost, adopt } = await packageFrom(target);
    let saved: SavedFile;
    try {
      saved = await backend.saveDocx(file.id, path, adopt(target.content()));
    } finally {
      await backend.close(file.id);
    }
    // Opened again, so the images on the page are those of the package.
    tellLost(showAgain(target, await withFonts(backend.open(saved.path))), lost);
    return true;
  } catch (error) {
    notify({ tone: "error", text: t("files.saveFailed", { name: nameOf(path), reason: describeError(error) }) });
    return false;
  } finally {
    release(true);
  }
}

// ---------------------------------------------------------------- closing

/** Whether the document can go away: it is saved, or the user does not want its changes. */
async function settle(target: OpenDocument): Promise<boolean> {
  target.story?.close();
  await writing.get(target.key)?.catch(() => undefined);
  if (!target.view.dirty) return true;
  activate(target.key, false);
  const answer = await ask({
    title: t("files.unsavedTitle", { name: target.view.title }), text: t("files.unsavedText"), cancel: "cancel",
    choices: [
      { value: "discard", label: t("files.dontSave"), variant: "danger" }, { value: "cancel", label: t("common.cancel") },
      { value: "save", label: t("common.save"), variant: "primary" },
    ],
  });
  if (answer === "cancel") return false;
  return answer === "discard" || save(target);
}

export async function closeDocument(key = documents.get().active): Promise<void> {
  const target = getDocument(key);
  if (!target || !(await settle(target)) || !getDocument(target.key)) return;
  removeDocument(target.key);
  if (!documents.get().list.length) await newDocument();
  else activeDocument()?.editor.view.focus();
}

let closing = false;
/** Asks about each document with changes. Returns whether the window can close. Asking again meanwhile changes nothing. */
export async function closeAll(): Promise<boolean> {
  if (closing) return false;
  closing = true;
  try {
    return await settleAll();
  } finally {
    closing = false;
  }
}
async function settleAll(): Promise<boolean> {
  const discarded: OpenDocument[] = [];
  for (const target of allDocuments()) {
    if (!(await settle(target))) return false;
    if (target.view.dirty) discarded.push(target);
  }
  // Closing removes their recovery copies too.
  await Promise.all(discarded.map((target) => backend.close(target.id).catch(() => undefined)));
  return true;
}

// ---------------------------------------------------------------- changes from outside

function tellOutside(target: OpenDocument, kind: "changed" | "removed"): void {
  notify({
    document: target.key, tag: "external", lasting: true, text: t(kind === "changed" ? "files.externalChanged" : "files.externalRemoved"),
    actions: [kind === "changed"
      ? { label: t("files.reload"), run: () => void reload(target) } : { label: t("common.save"), run: () => void save(target) }],
  });
}

export async function reload(target: OpenDocument): Promise<void> {
  const { path, title } = target.view;
  if (!path) return;
  if (target.view.dirty) {
    const answer = await ask({
      title: t("files.reloadTitle", { name: title }), text: t("files.reloadText"), cancel: "cancel",
      choices: [{ value: "cancel", label: t("common.cancel") }, { value: "reload", label: t("files.reload"), variant: "danger" }],
    });
    // The file is still different, so the notice stays.
    if (answer !== "reload") return tellOutside(target, "changed");
  }
  // What is typed from now on goes to the new one, and to the old one if the file cannot be read.
  const release = holdKeys();
  try {
    const file = await withFonts(backend.reload(target.id));
    if (getDocument(target.key) !== target) return void backend.close(file.id);
    showAgain(target, file);
  } catch (error) {
    notify({ tone: "error", document: target.key, tag: "external", text: t("files.reloadFailed", { name: title, reason: whyNotOpened(error) }),
      actions: [{ label: t("files.reload"), run: () => void reload(target) }] });
  } finally {
    release(true);
  }
}

export function watchFiles(): () => void {
  return backend.onFileChanged(({ id, kind }) => {
    const target = byId(id);
    if (!target) return;
    updateView(target, { external: kind });
    tellOutside(target, kind);
    if (kind === "removed") target.markDirty();
  });
}

// ---------------------------------------------------------------- recovery

const IDLE = 3000;
const LONGEST = 30_000;

/** Keeps a copy of unsaved work a moment after the last edit, and at least twice a minute while typing. */
export function keepSnapshots(): () => void {
  const pending = new Map<string, { timer: number; since: number }>();
  const kept = new Set<string>();
  let failed = false;
  const take = (key: string) => {
    pending.delete(key);
    const target = getDocument(key);
    if (!target) return void kept.delete(key);
    if (!target.view.dirty) {
      if (kept.delete(key)) void backend.discardSnapshot(target.id).catch(() => undefined);
      return;
    }
    requestIdleCallback(() => {
      if (getDocument(key) !== target || !target.view.dirty || writing.has(key)) return;
      kept.add(key);
      target.story?.commit();
      const content = target.view.format === "docx" ? target.content() : target.textContent();
      backend.saveSnapshot(target.id, target.view.title, content).then(() => { failed = false; }, (error: unknown) => {
        if (failed || codeOf(error) === "closed") return;
        failed = true;
        notify({ tone: "error", document: key, tag: "snapshot", text: t("files.autosaveFailed", { reason: describeError(error) }) });
      });
    }, { timeout: 2000 });
  };
  const soon = (key: string) => {
    const waiting = pending.get(key);
    const now = performance.now();
    const since = waiting?.since ?? now;
    clearTimeout(waiting?.timer);
    pending.set(key, { since, timer: window.setTimeout(() => take(key), Math.max(0, Math.min(IDLE, since + LONGEST - now))) });
  };
  const stop = [
    contentRevision.subscribe(() => {
      const { active } = documents.get();
      if (active) soon(active);
    }),
    // A merged letter or a template has work to keep before anyone edits it.
    documents.subscribe(() => {
      for (const { key, dirty } of documents.get().list) if (dirty && !kept.has(key) && !pending.has(key)) soon(key);
    }),
  ];
  return () => stop.forEach((end) => end());
}

/** In the tab until it is saved, before the extension of a text file. */
function recoveredTitle({ name, path, format }: Recovery): string {
  const title = (path && format === "docx" ? titleOf(name) : name || t("files.untitled", { number: 1 })).replace(/ \((recuperado|recovered)\)/, "");
  return title.replace(format === "docx" ? /$/ : /(\.\w+)?$/, (extension) => ` (${t("files.recovered")})${extension}`);
}

/** Offers what a previous session left unsaved. What is not chosen stays for the next time. */
async function recover(): Promise<void> {
  const look = () => backend.recoveries().catch(() => []);
  for (let found = await look(); found.length; found = await look()) {
    const { answer, chosen } = await askAbout({
      title: t("files.recoverTitle"), text: t("files.recoverText"), cancel: "later",
      options: found.map((item) => ({
        key: item.key, label: item.name || t("files.untitled", { number: 1 }),
        detail: [formatDate(item.savedAt), item.path?.slice(0, -nameOf(item.path).length).replace(/[\\/]$/, "")].filter(Boolean).join(" · "),
      })),
      choices: [
        { value: "discard", label: t("files.discard"), variant: "danger", needsOptions: true }, { value: "later", label: t("files.later") },
        { value: "recover", label: t("files.recover"), variant: "primary", needsOptions: true },
      ],
    });
    if (answer === "later") return;
    const picked = found.filter(({ key }) => chosen.includes(key));
    if (answer === "discard") {
      const sure = await ask({
        title: t("files.discardTitle", { count: picked.length }), text: t("files.discardText"), cancel: "keep",
        items: picked.map((item) => item.name || t("files.untitled", { number: 1 })),
        choices: [{ value: "discard", label: t("files.discard"), variant: "danger" }, { value: "keep", label: t("files.keep"), variant: "primary" }],
      });
      if (sure === "discard") await Promise.all(picked.map(({ key }) => backend.discardRecovery(key).catch(() => undefined)));
      continue;
    }
    for (const item of picked) {
      try {
        const file = await withFonts(backend.openRecovery(item.key));
        const { key } = show(file, recoveredTitle(item));
        if (item.path && !file.path) notify({ document: key, tag: "recovered", lasting: true, text: t("files.recoveredCopy", { name: nameOf(item.path) }) });
      } catch (error) {
        notify({ tone: "error", text: t("files.openFailed", { name: item.name, reason: whyNotOpened(error) }) });
      }
    }
    return;
  }
}

/** The first documents of the window. */
export async function start(): Promise<void> {
  const [paths, blank] = await Promise.all([backend.startupFiles(), backend.newDocx()]);
  if (paths.length) await openPaths(paths);
  if (documents.get().list.length) spare = blank;
  else addDocument(blank, { title: untitled() }).editor.view.focus();
  prepareSpare();
  void backend.ready();
  await recover();
}

// ---------------------------------------------------------------- output

async function withPages<T>(target: OpenDocument, work: () => Promise<T>): Promise<T | undefined> {
  target.story?.close();
  const layout = getLayout(target.editor.view)!;
  const { mode } = target.layout;
  if (mode === "web") layout.setMode("pages");
  layout.flush();
  let result: T | undefined;
  try {
    await printPages(target.editor.view, async () => { result = await work(); });
  } finally {
    if (mode === "web") layout.setMode("web");
  }
  return result;
}

export async function print(target = activeDocument()): Promise<void> {
  if (!target) return;
  try {
    await withPages(target, () => backend.print());
  } catch (error) {
    notify({ tone: "error", text: t("files.printFailed", { reason: describeError(error) }) });
  }
}

export async function exportPdf(target = activeDocument()): Promise<void> {
  if (!target || !(await confirmFonts(target, "pdf"))) return;
  const { path, title } = target.view;
  const suggested = `${(path ?? title).replace(/\.(docx|docm|dotx|dotm|md|markdown|txt)$/i, "")}.pdf`;
  const chosen = await backend.pickSave({ suggested, formats: ["pdf"] });
  if (!chosen) return;
  try {
    const saved = await withPages(target, () => backend.exportPdf(chosen));
    if (saved) notify({ text: t("files.pdfDone", { name: saved.name }), actions: [{ label: t("files.show"), run: () => void backend.showInFolder(saved.path) }] });
  } catch (error) {
    notify({ tone: "error", text: t("files.pdfFailed", { reason: describeError(error) }) });
  }
}

// ---------------------------------------------------------------- images and links

export async function insertImageFiles(editor: Editor, images: readonly { name: string; bytes: Uint8Array }[], replace = false): Promise<void> {
  const target = documentOf(editor);
  if (!target) return;
  for (const image of images) {
    try {
      const media = await backend.addMedia(target.id, image.bytes);
      const { state } = editor;
      const { selection } = state;
      if (replace && selection instanceof NodeSelection && selection.node.type.name === "image") {
        const { width } = selection.node.attrs as { width: number };
        const height = media.width && media.height ? Math.round((width * media.height) / media.width) : selection.node.attrs.height;
        const tr = state.tr.setNodeMarkup(selection.from, undefined, { ...selection.node.attrs, mediaId: media.id, height, crop: null, raw: null });
        setPart(state, tr, ["media", media.id], media);
        editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, selection.from)));
      } else run(editor, insertImage({ media }));
    } catch (error) {
      notify({ tone: "error", document: target.key, text: t("files.imageFailed", { reason: describeError(error) }) });
    }
  }
  editor.view.focus();
}

export async function pickImage(editor: Editor, replace = false): Promise<void> {
  const paths = await backend.pickOpen({ type: "images", multiple: !replace });
  try {
    const images = await Promise.all(paths.map(async (path) => ({ name: nameOf(path), bytes: await backend.readFile(path) })));
    await insertImageFiles(editor, images, replace);
  } catch (error) {
    notify({ tone: "error", text: t("files.imageFailed", { reason: describeError(error) }) });
  }
}

export async function openLink(href: string): Promise<void> {
  try {
    await backend.openExternal(href);
  } catch (error) {
    notify({ tone: "error", text: t("files.linkFailed", { reason: describeError(error) }) });
  }
}

/** Documents open; images go where they fall. */
export function acceptDrops(): () => void {
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
  const over = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer!.dropEffect = "copy";
  };
  const drop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const files = Array.from(event.dataTransfer!.files);
    const images = files.filter((file) => file.type.startsWith("image/"));
    const rest = files.filter((file) => !images.includes(file));
    if (rest.length) void backend.droppedPaths(rest).then(openPaths, (error: unknown) => notify({ tone: "error", text: describeError(error) }));
    const target = activeDocument();
    if (!images.length || !target) return;
    const at = target.editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (at) target.editor.commands.setTextSelection(at.pos);
    void Promise.all(images.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })))
      .then((list) => insertImageFiles(target.editor, list));
  };
  window.addEventListener("dragover", over, true);
  window.addEventListener("drop", drop, true);
  return () => {
    window.removeEventListener("dragover", over, true);
    window.removeEventListener("drop", drop, true);
  };
}

