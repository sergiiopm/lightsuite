/** Thin calls to the Rust commands in `src-tauri`. Nothing else talks to them. */
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { translate } from "@/app/i18n";
import type { Bookmark, Edit, Facts, Finding, May, Size, View } from "./model";
import "./locales";

export type ErrorCode =
  | "notFound" | "inUse" | "readOnly" | "accessDenied" | "diskFull" | "copyKept" | "changedOnDisk" | "notWritten" | "noDialog" | "alreadyOpen" | "passwordProtected"
  | "notPdf" | "notPicture" | "forbidden" | "refused" | "engine" | "damaged" | "tooLarge" | "unsupportedFormat" | "closed" | "stopped" | "busy" | "noReader" | "noProgram" | "blockedLink" | "unknown";

export class BackendError extends Error {
  readonly code: ErrorCode;
  /** With `alreadyOpen`, the document that has the file. */
  readonly documentId?: string;
  constructor(code: ErrorCode, detail = "", documentId?: string) {
    super(detail || code);
    this.name = "BackendError";
    this.code = code;
    this.documentId = documentId;
  }
}
export function describeError(error: unknown): string {
  if (!(error instanceof BackendError)) return `${translate("error.unknown")} ${error instanceof Error ? error.message : String(error)}`;
  const text = translate(`error.${error.code}`, { path: error.message });
  return error.code === "unknown" && error.message !== "unknown" ? `${text} ${error.message}` : text;
}

export interface Opened {
  id: string;
  /** Null until it is saved for the first time. */
  path: string | null;
  name: string;
  access: "write" | "readOnly" | "inUse";
  recovered: boolean;
  /** It had a new password, which was not kept. */
  relock: boolean;
  may: May;
  view: View;
}
export interface Outcome { revision: number; bytes: number; lost: string[] }
export interface Proof extends Outcome { token: number }
export interface Saved { path: string; name: string; revision: number; bytes: number; lost: string[] }
/** What did not go as editable text, with its pages from 1. The names are those of `Lost` in crates/pdf. */
export interface WordLoss { what: "unread" | "scan" | "drawing" | "turned" | "hidden" | "background" | "equation" | "notes" | "cut" | "lineNumbers" | "letters" | "recognised"; pages: number[] }
/** `missing`: the language of a scan, when this PC cannot read it well. `unread`: why the scans went as pictures, when it can be put right. */
export interface Word { path: string; name: string; bytes: number; lost: WordLoss[]; missing: string | null; unread: "noReader" | null }
export interface Recovery { key: string; path: string | null; name: string; savedAt: number }
/** By where long work tells how many pages are ready. See `long` in jobs.ts. */
export interface Step { done: number; total: number; /** Reading the text of scans, before what was asked. */ reading: boolean }
export type Steps = Channel<Step>;
export const newSteps = (listener: (step: Step) => void): Steps => new Channel(listener);
/** By the ids of the sheets. `scans`: pages that were only a picture. `left`: those that were not read because it was stopped. `missing`: the language of the text, when this PC cannot read it well. */
export interface Recognised { scans: number; left: number; done: number[]; empty: number[]; failed: number[]; missing: string | null }
export interface RecentFile { path: string; name: string; folder: string }

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    const failure = error as { code: ErrorCode; detail?: string; documentId?: string } | null;
    if (failure && typeof failure === "object" && "code" in failure) throw new BackendError(failure.code, failure.detail, failure.documentId);
    throw new BackendError("unknown", String(error));
  }
}
/** `listen` answers later than an effect may clean up, so stopping waits for it. */
function on<T>(event: string, listener: (payload: T) => void): () => void {
  let stopped = false;
  const listening = listen<T>(event, (message) => { if (!stopped) listener(message.payload); });
  return () => {
    stopped = true;
    void listening.then((stop) => stop());
  };
}
/** Commands that answer with JSON text already written arrive as bytes or as text. */
const parsed = async <T>(answer: Promise<unknown>): Promise<T> => {
  const value = await answer;
  if (value instanceof ArrayBuffer) return JSON.parse(new TextDecoder().decode(value)) as T;
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
};

type WebViewHost = { chrome?: { webview?: { postMessageWithAdditionalObjects?(message: string, objects: ArrayLike<File>): void } } };
let drops = 0;
export const PICTURES = ["png", "jpg", "jpeg"];
const PDF = () => [{ name: translate("files.pdfs"), extensions: ["pdf"] }];

export const backend = {
  open: (path: string, password?: string) => parsed<Opened>(call("open_file", { path, password })),
  reload: (id: string, password?: string) => parsed<Opened>(call("reload_file", { id, password })),
  close: (id: string) => call<void>("close_file", { id }),
  stopJob: (id: string, job: number) => call<void>("stop_job", { id, job }),
  save: (id: string, path: string, overwrite = false) => call<Saved>("save_file", { id, path, overwrite }),
  /** What is on screen as a Word document. For `long` in jobs.ts. */
  toWord: (id: string, path: string, job: number, steps: Steps) => call<Word>("to_word", { id, path, job, steps }),
  openWord: (path: string) => call<void>("open_word", { path }),
  /** Makes the file without saving it, to know what it weighs and what it loses. */
  outcome: (id: string) => call<Outcome>("outcome", { id }),
  prove: (id: string, size: Size | null) => call<Proof>("prove", { id, size }),

  edit: (id: string, edit: Edit, merge: boolean) => parsed<View>(call("edit", { id, edit, merge })),
  undo: (id: string) => parsed<View>(call("undo", { id })),
  redo: (id: string) => parsed<View>(call("redo", { id })),
  addFile: (id: string, path: string, password?: string) => parsed<{ source: number; view: View }>(call("add_file", { id, path, password })),
  addOpen: (id: string, other: string) => parsed<{ source: number; view: View }>(call("add_open", { id, other })),
  isScan: (id: string, sheet: number) => call<boolean>("is_scan", { id, sheet }),
  recognise: (id: string, job: number, steps: Steps) => call<Recognised>("recognise", { id, job, steps }),
  /** What it left ready goes into the document, as one step. */
  putRecognised: (id: string) => parsed<View>(call("put_recognised", { id })),
  takeOut: (id: string, sheets: number[], name: string) => parsed<Opened>(call("take_out", { id, sheets, name })),

  /** One page for each picture. */
  openPictures: (paths: readonly string[], name: string) => parsed<Opened>(call("open_pictures", { paths, name })),
  /** Beside `path`, each with its number when they are several. Answers where they are. */
  savePictures: (id: string, sheets: readonly number[], path: string) => call<string[]>("save_pictures", { id, sheets, path }),

  facts: (id: string, source: number, page: number) => parsed<Facts>(call("page_facts", { id, source, page })),
  search: (id: string, source: number, words: string, from: number) => parsed<Finding>(call("search", { id, source, words, from })),
  outline: (id: string, source: number) => parsed<Bookmark[]>(call("outline", { id, source })),
  /** `part` in pixels of a page of that width. `stamp` only makes the address another one when the picture changes. */
  picture: (id: string, sheet: number, width: number, stamp: string | number, part?: readonly number[]) =>
    `http://prooflight-media.localhost/${id}/${sheet}?w=${width}${part ? `&part=${part.join(",")}` : ""}&v=${stamp}`,
  proof: (id: string, token: number, page: number, width: number, part?: readonly number[]) =>
    `http://prooflight-media.localhost/${id}/${token}/${page}?w=${width}${part ? `&part=${part.join(",")}` : ""}`,
  /** The dialog of Windows. False when the person cancels. */
  print: (id: string, current: number, sheets: number[] | null) => call<boolean>("print_file", { id, current, sheets }),

  /** To join, a picture is as good as a PDF. */
  pickOpen: (pictures = false) => call<string[]>("pick_open", { filters: pictures ? [{ name: translate("make.both"), extensions: ["pdf", ...PICTURES] }] : PDF(), multiple: true }),
  pickPictures: () => call<string[]>("pick_open", { filters: [{ name: translate("make.pictures"), extensions: PICTURES }], multiple: true }),
  pickPicture: (suggested: string) => call<string | null>("pick_save", { suggested, filters: [{ name: "PNG", extensions: ["png"] }, { name: "JPEG", extensions: ["jpg"] }] }),
  pickSave: (suggested: string) => call<string | null>("pick_save", { suggested, filters: PDF() }),
  pickWord: (suggested: string) => call<string | null>("pick_save", { suggested, filters: [{ name: "Word", extensions: ["docx"] }] }),
  async droppedPaths(files: File[]): Promise<string[]> {
    const host = (window as unknown as WebViewHost).chrome?.webview;
    if (!host?.postMessageWithAdditionalObjects || !files.length) return [];
    const ticket = `drop-${++drops}`;
    // Only the browser process knows the paths. The name of the message is the one of Doclight's page.rs.
    host.postMessageWithAdditionalObjects(`doclight:${ticket}`, files);
    return call("dropped_paths", { ticket });
  },
  recentFiles: () => call<RecentFile[]>("recent_files"),
  forgetRecent: (path: string) => call<void>("forget_recent", { path }),
  showInFolder: (path: string) => call<void>("show_in_folder", { path }),
  openLink: (url: string) => call<void>("open_link", { url }),

  saveSnapshot: (id: string, title: string) => call<void>("save_snapshot", { id, title }),
  discardSnapshot: (id: string) => call<void>("discard_snapshot", { id }),
  recoveries: () => call<Recovery[]>("recoveries"),
  openRecovery: (key: string, passwords: string[]) => parsed<Opened>(call("open_recovery", { key, passwords })),
  discardRecovery: (key: string) => call<void>("discard_recovery", { key }),

  ready: () => call<void>("window_ready"),
  startupFiles: () => call<string[]>("startup_files"),
  /** There are more files in `startupFiles`, from a later start. */
  onOpenFiles: (listener: () => void) => on("open-files", listener),
  onFileChanged: (listener: (change: { id: string; kind: "changed" | "removed" }) => void) => on("file-changed", listener),

  setTitle: (title: string) => call<void>("window_title", { title }),
  minimize: () => call<void>("window_minimize"),
  toggleMaximize: () => call<void>("window_toggle_maximize"),
  requestClose: () => call<void>("window_request_close"),
  /** The listener answers whether the window can close. */
  onCloseRequested(listener: () => Promise<boolean>): void {
    void call("window_guard_close", { guarded: true });
    on("close-requested", async () => {
      // Answering at once tells Rust that the page is alive; if it hangs, a second try closes.
      void call("window_close_seen");
      if (await listener()) void call("window_destroy");
    });
  },
  onMaximizedChange(listener: (maximized: boolean) => void): () => void {
    const stop = on("window-maximized", listener);
    void call<boolean>("window_is_maximized").then(listener);
    return stop;
  },
  setMaximizeButton: (area: { x: number; y: number; width: number; height: number } | null) => call<void>("window_maximize_button", { area }),
  onMaximizeButton: (listener: (state: string) => void) => on("maximize-button", listener),
};
