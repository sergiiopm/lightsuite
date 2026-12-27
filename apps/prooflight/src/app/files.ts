/** Opening, saving, closing and recovering papers. Nothing here discards work without asking. After Doclight's. */
import "./locales";
import { formatDate, getLanguage, t } from "@/app/i18n";
import { ask, askAbout, dismiss, dismissTag, notify } from "@/app/messages";
import { BackendError, backend, describeError, PICTURES, type Opened, type Recovery } from "./backend";
import { sizeOf, tellLost } from "./lost";
import { plainName, type Paper } from "./paper";
import { askPassword } from "./password";
import { activate, activePaper, addPaper, allPapers, papers, edited, getPaper, removePaper } from "./session";

const nameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const codeOf = (error: unknown) => (error instanceof BackendError ? error.code : "unknown");
const byId = (id: string | undefined) => allPapers().find((paper) => paper.id === id);

// ---------------------------------------------------------------- opening

/** The usual reasons talk about saving a copy, which is no help with a file that has not been opened. */
function whyNotOpened(error: unknown): string {
  const code = codeOf(error);
  return code === "inUse" ? t("files.openInUse") : code === "accessDenied" ? t("files.openDenied") : describeError(error);
}
function show(file: Opened, title = plainName(file.name), replace?: string): Paper {
  const paper = addPaper(file, title, replace);
  if (file.access !== "write") {
    notify({
      document: paper.key, tag: "access", lasting: true, text: t(file.access === "inUse" ? "files.inUse" : "files.readOnly"),
      actions: [{ label: t("files.saveAs"), run: () => void saveAs(paper) }],
    });
  }
  if (file.relock) notify({ document: paper.key, tag: "relock", lasting: true, text: t("files.relock") });
  if (file.view.sources[0].xfa) notify({ document: paper.key, tag: "xfa", lasting: true, text: t("files.xfa") });
  focus(paper);
  return paper;
}
/** Those that open have it empty. Asks for the password as many times as needed, and answers null when the person gives up. */
export async function unlocked<T>(name: string, open: (password?: string) => Promise<T>): Promise<T | null> {
  let password: string | undefined;
  for (;;) {
    try {
      return await open(password);
    } catch (error) {
      if (codeOf(error) !== "passwordProtected") throw error;
      const answer = await askPassword(name, password !== undefined);
      if (answer === null) return null;
      password = answer;
    }
  }
}
/** Pages taken out, or pictures made into a PDF. */
export const showNew = (file: Opened): Paper => show(file, file.name);
/** Its place in the page is there after React draws it. */
const focus = (paper: Paper) => requestAnimationFrame(() => { if (activePaper() === paper && !document.querySelector("dialog[open]")) paper.focus(); });

const isPicture = (path: string) => PICTURES.some((kind) => path.toLowerCase().endsWith(`.${kind}`));
/** A PDF with one page for each. */
export async function openPictures(paths: readonly string[]): Promise<void> {
  const name = nameOf(paths[0]).replace(/\.[^.]+$/, "");
  try {
    const paper = showNew(await backend.openPictures(paths, name));
    if (paths.length > 1) notify({ document: paper.key, tag: "pictures", text: t("make.made", { count: paths.length }) });
  } catch (error) {
    notify({ tone: "error", text: t("make.notMade", { reason: describeError(error) }) });
  }
}
/** One after another, in the order given. Pictures go together, into a new PDF. */
export async function openPaths(paths: readonly string[]): Promise<void> {
  const pictures = paths.filter(isPicture);
  if (pictures.length) {
    await openPictures(pictures);
    return openPaths(paths.filter((path) => !isPicture(path)));
  }
  const failed: { path: string; reason: string }[] = [];
  for (const path of paths) {
    try {
      const file = await unlocked(nameOf(path), (password) => backend.open(path, password));
      if (file) show(file);
    } catch (error) {
      const already = error instanceof BackendError && error.code === "alreadyOpen" ? byId(error.documentId) : undefined;
      if (already) activate(already.key);
      else {
        failed.push({ path, reason: whyNotOpened(error) });
        if (codeOf(error) === "notFound") void backend.forgetRecent(path);
      }
    }
  }
  if (failed.length === 1) notify({ tone: "error", text: t("files.openFailed", { name: nameOf(failed[0].path), reason: failed[0].reason }) });
  else if (failed.length) notify({ tone: "error", text: [t("files.notOpened", { count: failed.length }), ...reasonsOf(failed)].join("\n") });
}
/** A line for each reason, with the files it is about. */
function reasonsOf(failed: readonly { path: string; reason: string }[]): string[] {
  const most = 5;
  return [...Map.groupBy(failed, ({ reason }) => reason)].map(([reason, files]) => {
    const names = files.map(({ path }) => nameOf(path));
    const list = names.length > most ? [...names.slice(0, most - 1), t("files.moreFiles", { count: names.length - most + 1 })] : names;
    return `${reason} ${new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format(list)}.`;
  });
}
/** One dialog of Windows at a time: until the first one covers the window, a second Ctrl+S would bring another. */
let picking: Promise<unknown> | null = null;
let since = 0;
const TWICE = 1000;
async function pick<T>(show: () => Promise<T>): Promise<T | null> {
  // The same key pressed twice. Later than that the window only has the keys if the dialog is gone and about to answer.
  if (picking && performance.now() - since < TWICE) return null;
  while (picking) await picking;
  since = performance.now();
  const shown = show();
  picking = shown.catch(() => undefined).then(() => { picking = null; });
  return shown;
}
export async function openWithDialog(): Promise<void> {
  try {
    await openPaths((await pick(() => backend.pickOpen())) ?? []);
  } catch (error) {
    notify({ tone: "error", tag: "dialog", text: describeError(error), actions: [{ label: t("files.retry"), run: () => void openWithDialog() }] });
  }
}

/** What is half done and has to be in the file, as a signature that is still being drawn. */
export const beforeFile: ((paper: Paper) => Promise<void>)[] = [];
async function settled(paper: Paper): Promise<void> {
  for (const finish of beforeFile) await finish(paper);
  await paper.settled();
}

// ---------------------------------------------------------------- saving
//
// A save ends in one of three ways: the file is on the disk and was read back, the person cancelled, or they
// are told that it was not saved. What tells is never tied to a tab, because it may not be the one they look at.

const writing = new Map<string, Promise<boolean>>();
const SLOW = 6000;
const told = new Map<string, number>();
function tell(paper: Paper, name: string, error: unknown, again: () => void): void {
  untell(paper);
  told.set(paper.key, notify({ tone: "error", text: t("files.saveFailed", { name, reason: describeError(error) }), actions: getPaper(paper.key) && [{ label: t("files.retry"), run: again }] }));
}
function untell(paper: Paper): void {
  dismiss(told.get(paper.key) ?? 0);
  told.delete(paper.key);
}
/** One write at a time for each paper. */
function queue(paper: Paper, work: () => Promise<boolean>): Promise<boolean> {
  const next = (writing.get(paper.key) ?? Promise.resolve(true)).catch(() => false).then(async () => {
    paper.set({ saving: true });
    let slow = 0;
    const timer = window.setTimeout(() => { slow = notify({ text: t("files.slowSave", { name: paper.view.title }), lasting: true }); }, SLOW);
    try {
      return await work();
    } finally {
      clearTimeout(timer);
      dismiss(slow);
      paper.set({ saving: false });
    }
  });
  writing.set(paper.key, next);
  void next.finally(() => { if (writing.get(paper.key) === next) writing.delete(paper.key); }).catch(() => undefined);
  return next;
}
async function saveTo(paper: Paper, path: string, overwrite = false): Promise<boolean> {
  try {
    return await queue(paper, async () => {
      await settled(paper);
      const saved = await backend.save(paper.id, path, overwrite);
      paper.saved(saved, plainName(saved.name));
      untell(paper);
      const lost = tellLost(saved.lost).map(({ text }) => text).filter((text) => !paper.known.has(text));
      notify({ document: paper.key, tag: "saved", text: t(lost.length ? "files.savedLost" : "files.saved", { size: sizeOf(saved.bytes), lost: lost.join(" ") }) });
      lost.forEach((text) => paper.known.add(text));
      for (const tag of ["access", "external", "recovered"]) dismissTag(tag, paper.key);
      return true;
    });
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
      return answer === "overwrite" ? saveTo(paper, path, true) : answer === "copy" && saveAs(paper);
    }
    if (["inUse", "readOnly", "accessDenied", "notFound", "diskFull", "alreadyOpen", "unsupportedFormat"].includes(code)) {
      const answer = await ask({
        title: t("files.saveFailedTitle", { name }), text: describeError(error), cancel: "cancel",
        choices: [{ value: "cancel", label: t("common.cancel") }, { value: "copy", label: t("files.saveAs"), variant: "primary" }],
      });
      return answer === "copy" && saveAs(paper);
    }
    tell(paper, name, error, () => void saveTo(paper, path, overwrite));
    return false;
  }
}
/** What it would lose, asked before writing over the file that still has it. Null when the person takes it back. */
async function warned(paper: Paper, path: string): Promise<"save" | "copy" | null> {
  await settled(paper);
  const outcome = await backend.outcome(paper.id);
  const lost = tellLost(outcome.lost).filter(({ text, grave }) => grave && !paper.known.has(text)).map(({ text }) => text);
  if (!lost.length) return "save";
  const answer = await ask({
    title: t("files.lostTitle", { name: nameOf(path) }), text: t("files.lostText"), items: lost, cancel: "cancel",
    choices: [{ value: "cancel", label: t("common.cancel") }, { value: "save", label: t("files.saveAnyway") }, { value: "copy", label: t("files.saveCopy"), variant: "primary" }],
  });
  if (answer === "cancel") return null;
  // Asked once for each thing that is lost.
  if (answer === "save") lost.forEach((text) => paper.known.add(text));
  return answer;
}
/** Resolves to whether the paper ended up saved. */
export async function save(paper = activePaper()): Promise<boolean> {
  if (!paper) return false;
  const { path } = paper.view;
  if (!path) return saveAs(paper);
  await settled(paper);
  if (!paper.view.dirty) return true;
  try {
    const answer = await warned(paper, path);
    return answer === "copy" ? saveAs(paper) : answer === "save" && await saveTo(paper, path);
  } catch (error) {
    tell(paper, nameOf(path), error, () => void save(paper));
    return false;
  }
}
export async function saveAs(paper = activePaper()): Promise<boolean> {
  if (!paper) return false;
  try {
    await settled(paper);
    const path = await pick(() => backend.pickSave(paper.view.path ?? `${paper.view.title}.pdf`));
    return path !== null && await saveTo(paper, path);
  } catch (error) {
    tell(paper, paper.view.title, error, () => void saveAs(paper));
    return false;
  }
}

/** `sheets`: only those. The dialog of Windows asks the rest. */
export async function printPaper(paper: Paper, sheets: readonly number[] | null = null): Promise<void> {
  try {
    await settled(paper);
    await backend.print(paper.id, paper.now, sheets && [...sheets]);
  } catch (error) {
    notify({ tone: "error", document: paper.key, tag: "print", text: describeError(error) });
  }
}

// ---------------------------------------------------------------- closing

/** Whether the paper can go away: it is saved, or its changes are not wanted. */
async function settle(paper: Paper): Promise<boolean> {
  await writing.get(paper.key)?.catch(() => undefined);
  await settled(paper);
  if (!paper.view.dirty) return true;
  activate(paper.key, false);
  const answer = await ask({
    title: t("files.unsavedTitle", { name: paper.view.title }), text: t("files.unsavedText"), cancel: "cancel",
    choices: [
      { value: "discard", label: t("files.dontSave"), variant: "danger" }, { value: "cancel", label: t("common.cancel") },
      { value: "save", label: t("common.save"), variant: "primary" },
    ],
  });
  return answer !== "cancel" && (answer === "discard" || save(paper));
}
export async function closePaper(key = papers.get().active): Promise<void> {
  const paper = getPaper(key);
  if (!paper || !(await settle(paper)) || !getPaper(paper.key)) return;
  removePaper(paper.key);
  const next = activePaper();
  if (next) focus(next);
}
let closing = false;
/** Asks about each paper with changes. Returns whether the window can close. */
export async function closeAll(): Promise<boolean> {
  if (closing) return false;
  closing = true;
  try {
    const discarded: Paper[] = [];
    for (const paper of allPapers()) {
      if (!(await settle(paper))) return false;
      if (paper.view.dirty) discarded.push(paper);
    }
    // Closing removes their recovery copies too.
    await Promise.all(discarded.map((paper) => backend.close(paper.id).catch(() => undefined)));
    return true;
  } finally {
    closing = false;
  }
}

// ---------------------------------------------------------------- changes from outside

function tellOutside(paper: Paper, kind: "changed" | "removed"): void {
  notify({
    document: paper.key, tag: "external", lasting: true, text: t(kind === "changed" ? "files.externalChanged" : "files.externalRemoved"),
    actions: [kind === "changed" ? { label: t("files.reload"), run: () => void reload(paper) } : { label: t("common.save"), run: () => void save(paper) }],
  });
}
export async function reload(paper: Paper): Promise<void> {
  const { title } = paper.view;
  if (paper.view.dirty) {
    const answer = await ask({
      title: t("files.reloadTitle", { name: title }), text: t("files.reloadText"), cancel: "cancel",
      choices: [{ value: "cancel", label: t("common.cancel") }, { value: "reload", label: t("files.reload"), variant: "danger" }],
    });
    // The file is still different, so the notice stays.
    if (answer !== "reload") return tellOutside(paper, "changed");
  }
  try {
    const { place, zoom } = paper;
    const file = await unlocked(title, (password) => backend.reload(paper.id, password));
    if (!file) return tellOutside(paper, "changed");
    if (!getPaper(paper.key)) return void backend.close(file.id);
    const next = show(file, undefined, paper.key);
    Object.assign(next, { zoom, place: place && { ...place, sheet: -1 } });
    next.pulse();
  } catch (error) {
    notify({ tone: "error", document: paper.key, tag: "external", text: t("files.reloadFailed", { name: title, reason: whyNotOpened(error) }),
      actions: [{ label: t("files.reload"), run: () => void reload(paper) }] });
  }
}
export function watchFiles(): void {
  backend.onFileChanged(({ id, kind }) => {
    const paper = byId(id);
    if (!paper) return;
    tellOutside(paper, kind);
    if (kind === "removed") paper.lost();
  });
}

// ---------------------------------------------------------------- recovery

const IDLE = 3000;
const LONGEST = 30_000;
/** Keeps a copy of unsaved work a moment after the last edit, and at least twice a minute while typing. */
export function keepSnapshots(): void {
  const pending = new Map<string, { timer: number; since: number }>();
  let failed = false;
  const take = async (key: string) => {
    pending.delete(key);
    const paper = getPaper(key);
    if (!paper) return;
    // If that save fails, this copy is all there is.
    if (writing.has(key)) return void writing.get(key)!.catch(() => undefined).then(() => plan(key));
    try {
      if (!paper.view.dirty) return await backend.discardSnapshot(paper.id);
      await paper.settled();
      // Asked for now, so a save that comes later wins.
      if (paper.view.dirty && getPaper(key) === paper) await backend.saveSnapshot(paper.id, paper.view.title);
      failed = false;
    } catch (error) {
      if (failed || codeOf(error) === "closed") return;
      failed = true;
      notify({ tone: "error", document: key, tag: "snapshot", text: t("files.autosaveFailed", { reason: describeError(error) }) });
    }
  };
  const plan = (key: string) => {
    const now = performance.now();
    const waiting = pending.get(key);
    const since = waiting?.since ?? now;
    clearTimeout(waiting?.timer);
    pending.set(key, { since, timer: window.setTimeout(() => void take(key), Math.max(0, Math.min(IDLE, since + LONGEST - now))) });
  };
  edited.subscribe(() => plan(edited.get()!.key));
}

/** Offers what a previous session left unsaved. What is not chosen stays for the next time. */
async function recover(): Promise<void> {
  const look = () => backend.recoveries().catch((): Recovery[] => []);
  const label = (item: Recovery) => item.name;
  for (let found = await look(); found.length; found = await look()) {
    const { answer, chosen } = await askAbout({
      title: t("files.recoverTitle"), text: t("files.recoverText"), cancel: "later",
      options: found.map((item) => ({
        key: item.key, label: label(item), detail: [formatDate(item.savedAt), item.path?.slice(0, -nameOf(item.path).length).replace(/[\\/]$/, "")].filter(Boolean).join(" · "),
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
        title: t("files.discardTitle", { count: picked.length }), text: t("files.discardText"), cancel: "keep", items: picked.map(label),
        choices: [{ value: "discard", label: t("files.discard"), variant: "danger" }, { value: "keep", label: t("files.keep"), variant: "primary" }],
      });
      if (sure === "discard") await Promise.all(picked.map(({ key }) => backend.discardRecovery(key).catch(() => undefined)));
      continue;
    }
    for (const item of picked) {
      try {
        // Each file that was joined may have its own.
        const passwords: string[] = [];
        const file = await unlocked(label(item), (password) => backend.openRecovery(item.key, password === undefined ? passwords : (passwords.push(password), passwords)));
        if (!file) continue;
        const title = plainName(label(item)).replace(/ \((recuperada|recovered)\)/, "");
        const { key } = show(file, `${title} (${t("files.recovered")})`);
        if (item.path && !file.path) notify({ document: key, tag: "recovered", lasting: true, text: t("files.recoveredCopy", { name: nameOf(item.path) }) });
      } catch (error) {
        notify({ tone: "error", text: t("files.openFailed", { name: item.name, reason: whyNotOpened(error) }) });
      }
    }
    return;
  }
}

/** What was opened from outside and nobody has taken yet. */
export const openWaiting = async () => openPaths(await backend.startupFiles());

/** The first papers of the window. */
export async function start(): Promise<void> {
  const paths = await backend.startupFiles();
  // The window does not wait for a file that is slow or asks for a password.
  requestAnimationFrame(() => setTimeout(() => void backend.ready()));
  await openPaths(paths);
  // Those that came before the page was listening.
  await openWaiting();
  await recover();
}

/** Files dropped are for the table when it wants them, and if not they are opened. */
export function acceptDrops(table: { over(x: number, y: number): void; leave(): void; drop(paths: string[]): boolean }): void {
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
  window.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer!.dropEffect = "copy";
    table.over(event.clientX, event.clientY);
  }, true);
  // Out of the window there is nothing under the pointer.
  window.addEventListener("dragleave", (event) => { if (hasFiles(event) && !event.relatedTarget) table.leave(); }, true);
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    backend.droppedPaths([...event.dataTransfer!.files]).then((paths) => { if (!table.drop(paths)) return openPaths(paths); }, (error: unknown) => {
      table.leave();
      notify({ tone: "error", text: describeError(error) });
    });
  }, true);
}
