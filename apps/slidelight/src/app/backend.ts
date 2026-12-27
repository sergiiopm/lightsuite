/** Thin calls to the Rust commands in `src-tauri`. Nothing else talks to them. */
import { getName, getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getLanguage, translate } from "@/app/i18n";
import type { Look } from "~/script/looks";
import type { Changed, Composition, Edit, Fitted, LayoutView, Letters, Picked, ShapeInfo, Read, Styles, TextAt, Theme, Wear } from "./model";
import "./locales";

export type ErrorCode =
  | "notFound" | "inUse" | "readOnly" | "accessDenied" | "diskFull" | "copyKept" | "changedOnDisk" | "notWritten" | "noDialog" | "notTaken" | "alreadyOpen" | "passwordProtected"
  | "legacyFormat" | "notPptx" | "damaged" | "missingPart" | "tooLarge" | "unsupportedFormat" | "closed" | "blockedLink" | "unknown";

export class BackendError extends Error {
  readonly code: ErrorCode;
  /** With `alreadyOpen`, the deck that has the file. */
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

export interface OpenedDeck {
  id: string;
  /** Null until it is saved for the first time. */
  path: string | null;
  name: string;
  /** The extension it can be saved with. */
  kind: string;
  access: "write" | "readOnly" | "inUse";
  recovered: boolean;
  /** Written here, so it has a script. */
  scripted: boolean;
  /** Of what is written in it, for its spelling. */
  language: string;
  /** Pixels at 96 per inch. */
  size: [number, number];
  deck: Changed;
}
export interface Saved { path: string; name: string; revision: number }
export interface Recovery { key: string; path: string | null; name: string; savedAt: number }
export interface RecentFile { path: string; name: string; folder: string }

async function call<T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  try {
    return await invoke<T>(command, args, headers && { headers });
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

/** `objects`: slides with something that is not drawn, and its kinds. `slide` is one that cannot be drawn at all. */
export interface Lacks { fonts: string[]; objects: [slide: number, kinds: string[]][]; /** Drawn, but simpler than PowerPoint does. */ simpler: [slide: number, kinds: string[]][] }
/** `there`: it can be read, but only a player knows whether it plays. `away`: of the network or of the internet, and nobody looked. */
export interface ReelAt extends Picked { slide: number; video: boolean; state: "there" | "type" | "missing" | "away"; url: string | null }
/** A comment. `when`: as the file says it. `shape`: what it is about. `at`: its place, in EMU. */
export interface Remark { author: string; when: string; text: string; done: boolean; shape: Picked | null; at: [number, number] | null; answers: Remark[] }
export interface Screen { name: string; x: number; y: number; width: number; height: number; scale: number; primary: boolean }
/** `own`: the one with this window. `audience`: the one with the slide alone, if there is. */
export interface Screens { list: Screen[]; own: string; audience: string | null }

type WebViewHost = { chrome?: { webview?: { postMessageWithAdditionalObjects?(message: string, objects: ArrayLike<File>): void } } };
let drops = 0;
const filter = (kinds: string[]) => [{ name: translate(kinds[0] === "pdf" ? "print.file" : "files.presentations"), extensions: kinds }];

export const backend = {
  newDeck: () => parsed<OpenedDeck>(call("new_deck", { language: getLanguage() === "es" ? "es-ES" : "en-US" })),
  open: (path: string) => parsed<OpenedDeck>(call("open_deck", { path })),
  reload: (id: string) => parsed<OpenedDeck>(call("reload_deck", { id })),
  close: (id: string) => call<void>("close_deck", { id }),
  save: (id: string, path: string, overwrite = false) => call<Saved>("save_deck", { id, path, overwrite }),

  edit: (id: string, edit: Edit, merge: boolean, before: string | null, after: string | null) => call<Changed>("deck_edit", { id, edit, merge, before, after }),
  undo: (id: string) => call<Changed | null>("deck_undo", { id }),
  redo: (id: string) => call<Changed | null>("deck_redo", { id }),
  fit: (id: string, slide: number, rev: number, texts: Fitted[]) => call<boolean>("deck_fit", { id, slide, rev, texts }),
  render: (id: string, slides: number[]) => call<string[]>("deck_render", { id, slides }),
  previews: (id: string, slide: number) => call<[Composition, string][]>("deck_previews", { id, slide }),
  /** Bytes of a picture for the next change. With a drawing go its PNG and then the SVG. */
  stash: (id: string, bytes: Uint8Array, drawing = 0) => call<number>("stash_media", bytes, { "x-deck": id, "x-svg": String(drawing) }),
  mediaUrl: (id: string, part: string) => `http://slidelight-media.localhost/${id}/${encodeURIComponent(part)}`,
  theme: (id: string) => call<Theme>("deck_theme", { id }),
  looks: (id: string, slide: number) => call<[string, Theme, string][]>("deck_looks", { id, slide }),
  layouts: (id: string, slide: number, filled: boolean) => call<[[LayoutView, string][], string | null]>("deck_layouts", { id, slide, with: filled }),
  shapes: (id: string, slide: number) => call<ShapeInfo[]>("deck_shapes", { id, slide }),
  texts: (id: string, slides: number[]) => parsed<TextAt[][]>(call("deck_texts", { id, slides })),
  read: (id: string, slides: number[]) => parsed<Read[]>(call("deck_read", { id, slides })),
  preview: (id: string, slide: number, edit: Edit) => call<string>("deck_preview", { id, slide, edit }),
  /** Goes through all the slides. */
  /** The outline of each shape at a size: its pieces, and whether they are filled and have a line. */
  outlines: (shapes: [name: string, w: number, h: number][]) => call<[path: string, fill: boolean, line: boolean][][]>("shape_outlines", { shapes }),
  lacks: (id: string) => call<Lacks>("deck_lacks", { id }),
  /** Its videos and sounds, looked for one by one. */
  reels: (id: string) => call<ReelAt[]>("deck_reels", { id }),
  /** The comments of each slide that has any. */
  remarks: (id: string) => parsed<[slide: number, remarks: Remark[]][]>(call("deck_remarks", { id })),
  /** Keeps shapes of a slide, or pictures of the script by their lines, to be pasted in any deck. */
  copy: (id: string, key: string, { slide, shapes = [], lines = [] }: { slide?: number; shapes?: readonly Picked[]; lines?: readonly number[] }) => call<void>("deck_copy", { id, key, slide, shapes, lines }),
  /** Keeps whole slides, to be pasted in any deck. */
  carry: (id: string, key: string, slides: readonly number[]) => call<void>("deck_carry", { id, key, slides }),
  /** Pictures copied elsewhere for lines that this script is about to have, as pairs of old and new. Answers the new ones there are. */
  adopt: (id: string, key: string, lines: readonly [number, number][]) => call<number[]>("deck_adopt", { id, key, lines }),
  styles: () => call<[string, string]>("slide_styles"),
  /** How every paragraph of some slides looks. */
  stylesOf: (id: string, slides: number[]) => parsed<Styles[]>(call("deck_styles", { id, slides })),
  /** Letters of the page after a change of each, and what is behind their keys. */
  relook: (letters: [Wear, Letters][]) => parsed<[Wear[], Record<string, Look>]>(call("relook", { letters })),
  installedFonts: () => call<string[]>("installed_fonts"),

  pickOpen: () => call<string[]>("pick_open", { filters: filter(["pptx", "pptm", "ppsx", "potx"]), multiple: true }),
  pickSave: (suggested: string, kind: string) => call<string | null>("pick_save", { suggested, filters: filter([kind]) }),
  /** The page as it is laid out for paper. */
  exportPdf: (path: string) => call<void>("export_pdf", { path }),
  /** The print dialog of Windows. */
  printPage: () => call<void>("print_page"),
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

  saveSnapshot: (id: string, title: string) => call<void>("save_snapshot", { id, title }),
  discardSnapshot: (id: string) => call<void>("discard_snapshot", { id }),
  recoveries: () => call<Recovery[]>("recoveries"),
  openRecovery: (key: string) => parsed<OpenedDeck>(call("open_recovery", { key })),
  discardRecovery: (key: string) => call<void>("discard_recovery", { key }),

  ready: () => call<void>("window_ready"),
  startupFiles: () => call<string[]>("startup_files"),
  /** There are more files in `startupFiles`, from a later start. */
  onOpenFiles: (listener: () => void) => on("open-files", listener),
  onFileChanged: (listener: (change: { id: string; kind: "changed" | "removed" }) => void) => on("file-changed", listener),

  product: async () => {
    const [name, version] = await Promise.all([getName(), getVersion()]);
    return { name, version };
  },
  setTitle: (title: string) => call<void>("window_title", { title }),
  minimize: () => call<void>("window_minimize"),
  toggleMaximize: () => call<void>("window_toggle_maximize"),
  /** The window covers its screen until `showEnd`. */
  showStart: () => call<Screens>("show_start"),
  showOpen: (name: string) => call<Screens>("show_open", { name }),
  showEnd: () => call<void>("show_end"),
  onScreens: (listener: (screens: Screens) => void) => on("screens-changed", listener),
  onShowLeave: (listener: () => void) => on("show-leave", listener),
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
  /** Null when it is in the dictionary of Windows. */
  checkWord: (word: string, language: string) => call<{ suggestions: string[] } | null>("check_word", { word, language }),
  /** To the one of the user, which other programs share. */
  addToDictionary: (word: string, language: string) => call<void>("add_to_dictionary", { word, language }),
  openLink: (url: string) => call<void>("open_link", { url }),
  setMaximizeButton: (area: { x: number; y: number; width: number; height: number } | null) => call<void>("window_maximize_button", { area }),
  onMaximizeButton: (listener: (state: string) => void) => on("maximize-button", listener),
};
