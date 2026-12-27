/** Opening, saving, closing and recovering decks. Nothing here discards work without asking. After Doclight's. */
import "./locales";
import { holdKeys } from "@/app/hold";
import { formatDate, getLanguage, t } from "@/app/i18n";
import { ask, askAbout, dismiss, dismissTag, notify } from "@/app/messages";
import { BackendError, backend, describeError, type OpenedDeck, type Recovery } from "./backend";
import { takeDropped } from "~/looks/pictures";
import { tellStill } from "~/present/motion";
import { tellReels } from "~/present/reels";
import { tellLacks } from "~/stage/lacks";
import type { Deck } from "./deck";
import { activate, activeDeck, addDeck, allDecks, decks, edited, getDeck, removeDeck } from "./session";

const nameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const titleOf = (name: string) => name.replace(/\.(pptx|pptm|ppsx|potx)$/i, "");
const codeOf = (error: unknown) => (error instanceof BackendError ? error.code : "unknown");
const byId = (id: string | undefined) => allDecks().find((deck) => deck.id === id);

// ---------------------------------------------------------------- opening

/** The usual reasons talk about saving a copy, which is no help with a file that has not been opened. */
function whyNotOpened(error: unknown): string {
  const code = codeOf(error);
  return code === "inUse" ? t("files.openInUse") : code === "accessDenied" ? t("files.openDenied") : describeError(error);
}
function untitled(): string {
  const used = new Set(decks.get().list.map(({ title }) => title));
  let number = 1;
  while (used.has(t("files.name", { number }))) number += 1;
  return t("files.name", { number });
}
function show(file: OpenedDeck, title = file.name ? titleOf(file.name) : untitled(), replace?: string): Deck {
  const current = activeDeck();
  const deck = addDeck(file, title, replace ?? (current?.untouched ? current.key : undefined));
  if (file.access !== "write") {
    notify({
      document: deck.key, tag: "access", lasting: true, text: t(file.access === "inUse" ? "files.inUse" : "files.readOnly"),
      actions: [{ label: t("files.saveAs"), run: () => void saveAs(deck) }],
    });
  }
  tellStill(deck);
  if (file.path || file.recovered) tellLacks(deck);
  tellReels(deck);
  focus(deck);
  return deck;
}
/** Its place in the page is there after React draws it. */
const focus = (deck: Deck) => requestAnimationFrame(() => { if (activeDeck() === deck && !document.querySelector("dialog[open]")) deck.focus(); });

/** An empty deck always ready, so the first letter after Ctrl+N already goes to the new one. */
let spare: OpenedDeck | null = null;
function prepareSpare(): void {
  if (!spare) requestIdleCallback(() => void backend.newDeck().then((file) => {
    if (spare) void backend.close(file.id);
    else spare = file;
  }, () => undefined), { timeout: 500 });
}
export async function newDeck(): Promise<void> {
  const release = holdKeys();
  let arrived = false;
  try {
    const file = spare ?? await backend.newDeck();
    spare = null;
    // Unlike a file, a second empty deck is what was asked for.
    const deck = addDeck(file, untitled());
    await new Promise((resolve) => requestAnimationFrame(resolve));
    deck.focus();
    arrived = true;
  } catch (error) {
    notify({ tone: "error", text: describeError(error) });
  } finally {
    release(arrived);
    prepareSpare();
  }
}
/** One after another, in the order given. */
export async function openPaths(paths: readonly string[]): Promise<void> {
  const failed: { path: string; reason: string }[] = [];
  for (const path of paths) {
    try {
      show(await backend.open(path));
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

// ---------------------------------------------------------------- saving
//
// A save ends in one of three ways: the file is on the disk and was read back, the person cancelled, or they
// are told that it was not saved. What tells is never tied to a tab, because it may not be the one they look at.

const writing = new Map<string, Promise<boolean>>();
const SLOW = 6000;
const told = new Map<string, number>();
function tell(deck: Deck, name: string, error: unknown, again: () => void): void {
  untell(deck);
  told.set(deck.key, notify({ tone: "error", text: t("files.saveFailed", { name, reason: describeError(error) }), actions: getDeck(deck.key) && [{ label: t("files.retry"), run: again }] }));
}
function untell(deck: Deck): void {
  dismiss(told.get(deck.key) ?? 0);
  told.delete(deck.key);
}
/** One write at a time for each deck. */
function queue(deck: Deck, work: () => Promise<boolean>): Promise<boolean> {
  const next = (writing.get(deck.key) ?? Promise.resolve(true)).catch(() => false).then(async () => {
    deck.set({ saving: true });
    let slow = 0;
    const timer = window.setTimeout(() => { slow = notify({ text: t("files.slowSave", { name: deck.view.title }), lasting: true }); }, SLOW);
    try {
      return await work();
    } finally {
      clearTimeout(timer);
      dismiss(slow);
      deck.set({ saving: false });
    }
  });
  writing.set(deck.key, next);
  void next.finally(() => { if (writing.get(deck.key) === next) writing.delete(deck.key); }).catch(() => undefined);
  return next;
}
async function saveTo(deck: Deck, path: string, overwrite = false): Promise<boolean> {
  try {
    return await queue(deck, async () => {
      await deck.flush();
      const saved = await backend.save(deck.id, path, overwrite);
      deck.saved(saved.path, titleOf(saved.name), saved.revision);
      untell(deck);
      for (const tag of ["access", "external", "recovered"]) dismissTag(tag, deck.key);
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
      return answer === "overwrite" ? saveTo(deck, path, true) : answer === "copy" && saveAs(deck);
    }
    if (["inUse", "readOnly", "accessDenied", "notFound", "diskFull", "alreadyOpen", "unsupportedFormat"].includes(code)) {
      const answer = await ask({
        title: t("files.saveFailedTitle", { name }), text: describeError(error), cancel: "cancel",
        choices: [{ value: "cancel", label: t("common.cancel") }, { value: "copy", label: t("files.saveAs"), variant: "primary" }],
      });
      return answer === "copy" && saveAs(deck);
    }
    tell(deck, name, error, () => void saveTo(deck, path, overwrite));
    return false;
  }
}
/** Resolves to whether the deck ended up saved. */
export async function save(deck = activeDeck()): Promise<boolean> {
  if (!deck) return false;
  return deck.view.path ? saveTo(deck, deck.view.path) : saveAs(deck);
}
export async function saveAs(deck = activeDeck()): Promise<boolean> {
  if (!deck) return false;
  try {
    const path = await pick(() => backend.pickSave(deck.view.path ?? `${deck.view.title}.${deck.kind}`, deck.kind));
    return path !== null && await saveTo(deck, path);
  } catch (error) {
    tell(deck, deck.view.title, error, () => void saveAs(deck));
    return false;
  }
}

// ---------------------------------------------------------------- closing

/** Whether the deck can go away: it is saved, or its changes are not wanted. */
async function settle(deck: Deck): Promise<boolean> {
  await writing.get(deck.key)?.catch(() => undefined);
  await deck.settled();
  if (!deck.view.dirty) return true;
  activate(deck.key, false);
  const answer = await ask({
    title: t("files.unsavedTitle", { name: deck.view.title }), text: t("files.unsavedText"), cancel: "cancel",
    choices: [
      { value: "discard", label: t("files.dontSave"), variant: "danger" }, { value: "cancel", label: t("common.cancel") },
      { value: "save", label: t("common.save"), variant: "primary" },
    ],
  });
  return answer !== "cancel" && (answer === "discard" || save(deck));
}
export async function closeDeck(key = decks.get().active): Promise<void> {
  const deck = getDeck(key);
  if (!deck || !(await settle(deck)) || !getDeck(deck.key)) return;
  removeDeck(deck.key);
  const next = activeDeck();
  if (next) focus(next);
  else await newDeck();
}
let closing = false;
/** Asks about each deck with changes. Returns whether the window can close. */
export async function closeAll(): Promise<boolean> {
  if (closing) return false;
  closing = true;
  try {
    const discarded: Deck[] = [];
    for (const deck of allDecks()) {
      if (!(await settle(deck))) return false;
      if (deck.view.dirty) discarded.push(deck);
    }
    // Closing removes their recovery copies too.
    await Promise.all(discarded.map((deck) => backend.close(deck.id).catch(() => undefined)));
    return true;
  } finally {
    closing = false;
  }
}

// ---------------------------------------------------------------- changes from outside

function tellOutside(deck: Deck, kind: "changed" | "removed"): void {
  notify({
    document: deck.key, tag: "external", lasting: true, text: t(kind === "changed" ? "files.externalChanged" : "files.externalRemoved"),
    actions: [kind === "changed" ? { label: t("files.reload"), run: () => void reload(deck) } : { label: t("common.save"), run: () => void save(deck) }],
  });
}
export async function reload(deck: Deck): Promise<void> {
  const { title } = deck.view;
  if (deck.view.dirty) {
    const answer = await ask({
      title: t("files.reloadTitle", { name: title }), text: t("files.reloadText"), cancel: "cancel",
      choices: [{ value: "cancel", label: t("common.cancel") }, { value: "reload", label: t("files.reload"), variant: "danger" }],
    });
    // The file is still different, so the notice stays.
    if (answer !== "reload") return tellOutside(deck, "changed");
  }
  try {
    const at = deck.index;
    const file = await backend.reload(deck.id);
    if (!getDeck(deck.key)) return void backend.close(file.id);
    const next = show(file, undefined, deck.key);
    next.go(next.order[Math.min(Math.max(at, 0), next.order.length - 1)]);
  } catch (error) {
    notify({ tone: "error", document: deck.key, tag: "external", text: t("files.reloadFailed", { name: title, reason: whyNotOpened(error) }),
      actions: [{ label: t("files.reload"), run: () => void reload(deck) }] });
  }
}
export function watchFiles(): void {
  backend.onFileChanged(({ id, kind }) => {
    const deck = byId(id);
    if (!deck) return;
    tellOutside(deck, kind);
    if (kind === "removed") deck.lost();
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
    const deck = getDeck(key);
    if (!deck) return;
    // If that save fails, this copy is all there is.
    if (writing.has(key)) return void writing.get(key)!.catch(() => undefined).then(() => plan(key));
    try {
      if (!deck.view.dirty) return await backend.discardSnapshot(deck.id);
      await deck.flush();
      // Asked for now, so a save that comes later wins.
      if (deck.view.dirty && getDeck(key) === deck) await backend.saveSnapshot(deck.id, deck.view.title);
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
  const label = (item: Recovery) => item.name || t("files.name", { number: 1 });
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
        const file = await backend.openRecovery(item.key);
        const title = titleOf(label(item)).replace(/ \((recuperada|recovered)\)/, "");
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

/** The first decks of the window. */
export async function start(): Promise<void> {
  const [paths, blank] = await Promise.all([backend.startupFiles(), backend.newDeck()]);
  if (paths.length) await openPaths(paths);
  if (decks.get().list.length) spare = blank;
  else focus(addDeck(blank, untitled()));
  prepareSpare();
  // After the first paint, so the window never shows up empty.
  requestAnimationFrame(() => setTimeout(() => void backend.ready()));
  // Those that came before the page was listening.
  await openWaiting();
  await recover();
}

/** Files dropped anywhere are opened. */
export function acceptDrops(): void {
  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
  window.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer!.dropEffect = "copy";
  }, true);
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    // Pictures go to the open deck. What is left is opened.
    backend.droppedPaths(takeDropped(event)).then(openPaths, (error: unknown) => notify({ tone: "error", text: describeError(error) }));
  }, true);
}
