/** The backend of the app: thin calls to the Rust commands in `src-tauri`. */
import { getName, getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { FontSource } from "@/editor/core/styles/font-faces";
import type { Backend, ButtonArea, DocumentFormat, FileFilter, OpenDialog, Unlisten, WindowInfo } from "./backend";
import { BackendError, type ErrorCode } from "./backend.error";
import { dialogFilters } from "./backend.filters";

const MEDIA = "http://doclight-media.localhost";

interface Failure {
  code: ErrorCode;
  detail?: string;
  documentId?: string;
}

async function call<T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>): Promise<T> {
  try {
    return await invoke<T>(command, args, headers ? { headers } : undefined);
  } catch (error) {
    const failure = error as Failure;
    if (failure && typeof failure === "object" && "code" in failure) {
      throw new BackendError(failure.code, failure.detail, failure.documentId);
    }
    throw new BackendError("unknown", String(error));
  }
}

/** Documents travel as bytes so that Rust parses them off the UI thread. Headers only hold ASCII. */
const send = <T>(command: string, content: unknown, headers: Record<string, string>): Promise<T> =>
  call(
    command,
    new TextEncoder().encode(JSON.stringify(content)),
    Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, encodeURIComponent(value)])),
  );

/** Known before the page asks anything. */
const label = (window as unknown as { __TAURI_INTERNALS__?: { metadata: { currentWindow: { label: string } } } }).__TAURI_INTERNALS__?.metadata.currentWindow.label ?? "";

/**
 * `listen` answers later than an effect may clean up, so stopping waits for it. Without a target it would also hear
 * what is for the other windows.
 */
function on<T>(event: string, listener: (payload: T) => void): Unlisten {
  let stopped = false;
  const listening = listen<T>(event, (message) => {
    if (!stopped) listener(message.payload);
  }, { target: label });
  return () => {
    stopped = true;
    void listening.then((stop) => stop());
  };
}

/** `#rrggbb`, for a new window to have the color of this one before its page is there. */
function background(): string {
  const color = getComputedStyle(document.body).backgroundColor.match(/\d+/g) ?? [];
  return `#${color.slice(0, 3).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}

type WebViewHost = { chrome?: { webview?: { postMessageWithAdditionalObjects?(message: string, objects: ArrayLike<File>): void } } };
let drops = 0;

export const native: Backend = {
  isNative: true,

  open: (path, options) => call("open_document", { path, asTemplate: options?.asTemplate ?? false }),
  reload: (id) => call("reload_document", { id }),
  newDocx: () => call("new_docx"),
  newText: (format) => call("new_text", { format }),
  saveDocx: (id, path, content, options) => send("save_docx", content, { id, path, overwrite: String(options?.overwrite ?? false) }),
  saveText: (id, path, content, options) => send("save_text", content, { id, path, overwrite: String(options?.overwrite ?? false) }),
  exportText: (path, content) => send("export_text", content, { path }),
  close: (id) => call("close_document", { id }),

  mediaUrl: (id, mediaId) => `${MEDIA}/part/${id}/${encodeURIComponent(mediaId)}`,
  relativeImageUrl: (id, source) => `${MEDIA}/near/${id}/${encodeURIComponent(source)}`,
  addMedia: (id, bytes) => call("add_media", bytes, { id }),
  copyParts: (from, to, ids) => call("copy_parts", { from, to, ids }),
  holdCopied: (id) => call("hold_copied", { id }),
  drawObjects: (id, objects, language) => call("draw_objects", { id, objects, language }),
  drawingRules: () => call("drawing_rules"),
  holdPrinted: (id) => call("hold_printed", { id }),

  readFile: async (path) => new Uint8Array(await call<ArrayBuffer>("read_file", { path })),
  pickOpen: (options: OpenDialog = {}) => {
    const filters: FileFilter[] = dialogFilters(options.type ?? "documents");
    return call("pick_open", { filters, multiple: options.multiple ?? false });
  },
  pickSave: ({ suggested, formats = ["docx", "md", "txt"] as (DocumentFormat | "pdf")[] }) => {
    const extension = suggested.slice(suggested.lastIndexOf(".") + 1).toLowerCase();
    // The dialog starts on the first filter.
    const ordered = [...formats].sort((a, b) => Number(b === extension) - Number(a === extension));
    return call("pick_save", { suggested, filters: ordered.flatMap((format) => dialogFilters(format)) });
  },
  pickFolder: () => call("pick_folder"),
  existing: (paths) => call("existing_files", { paths }),
  droppedPaths: async (files) => {
    const host = (window as unknown as WebViewHost).chrome?.webview;
    if (!host?.postMessageWithAdditionalObjects || files.length === 0) return [];
    const ticket = `drop-${label}-${++drops}`;
    // Only the browser process knows the paths, so the files go to it as they are.
    host.postMessageWithAdditionalObjects(`doclight:${ticket}`, files);
    return call("dropped_paths", { ticket });
  },

  recentFiles: () => call("recent_files"),
  forgetRecent: (path) => call("forget_recent", { path }),
  clearRecent: () => call("clear_recent"),

  saveSnapshot: (id, title, content) => send("save_snapshot", content, { id, title }),
  discardSnapshot: (id) => call("discard_snapshot", { id }),
  recoveries: () => call("recoveries"),
  openRecovery: (key) => call("open_recovery", { key }),
  discardRecovery: (key) => call("discard_recovery", { key }),

  region: () => call("region"),
  installedFonts: () => call("installed_fonts"),
  findFonts: async (names) => {
    const found = await call<{ name: string; installed: boolean; faces: { id: string; bold: boolean; italic: boolean; line: number }[]; local: FontSource["local"] }[]>("find_fonts", { names });
    return found.map((font) => ({ ...font, faces: font.faces.map(({ id, ...face }) => ({ ...face, url: `${MEDIA}/font/office/${id}` })) }));
  },
  checkWord: (word, language) => call("check_word", { word, language }),
  addToDictionary: (word, language) => call("add_to_dictionary", { word, language }),
  openExternal: (url) => call("open_external", { url }),
  showInFolder: (path) => call("show_in_folder", { path }),
  showNotices: () => call("show_notices"),
  print: async () => window.print(),
  exportPdf: (path) => call("export_pdf", { path }),

  ready: () => call("window_ready"),
  startupFiles: () => call("startup_files"),
  onOpenFiles: (listener) => on("open-files", listener),
  onFileChanged: (listener) => on("file-changed", listener),

  window: label,
  onWindows: (listener) => {
    const stop = on("windows", listener);
    void call<WindowInfo[]>("window_list").then(listener);
    return stop;
  },
  openWindow: (held) => call("open_window", { held, background: background() }),
  giveUpWindow: (label) => call("give_up_window", { label }),
  sendDocument: (id, content, to) => send("send_document", content, { id, to }),
  takeDocument: async () => {
    const bytes = await call<ArrayBuffer>("take_document");
    return bytes.byteLength ? JSON.parse(new TextDecoder().decode(bytes)) as unknown : null;
  },
  documentArrived: (id) => call("document_arrived", { id }),
  documentRefused: (id) => call("document_refused", { id }),
  onDocumentSent: (listener) => on("document-sent", listener),
  showDocument: (id) => call("show_document", { id }),
  onShowDocument: (listener) => on("show-document", listener),
  setBar: (area) => call("window_bar", { area: area && { x: area.x, y: area.y, width: area.width, height: area.height } }),
  onGuest: (listener) => on("guest", listener),
  guestShown: () => call("guest_shown"),
  onJoin: (listener) => on("join", listener),
  takeJoin: () => call("take_join"),
  joinEnded: () => call("join_ended"),

  setTitle: (title, document) => call("window_title", { title, document }),
  product: async () => {
    const [name, version] = await Promise.all([getName(), getVersion()]);
    return { name, version };
  },
  minimize: () => call("window_minimize"),
  toggleMaximize: () => call("window_toggle_maximize"),
  drag: (held) => call("window_drag", { held }),
  requestClose: () => call("window_request_close"),
  onCloseRequested: (listener) => {
    void call("window_guard_close", { guarded: true });
    const stop = on("close-requested", async () => {
      // Answering at once tells Rust that the page is alive; if it hangs, a second try closes.
      void call("window_close_seen");
      if (await listener()) void call("window_destroy");
    });
    return () => {
      stop();
      void call("window_guard_close", { guarded: false });
    };
  },
  onMaximizedChange: (listener) => {
    const stop = on("window-maximized", listener);
    void call<boolean>("window_is_maximized").then(listener);
    return stop;
  },
  setMaximizeButton: (area: ButtonArea | null) =>
    call("window_maximize_button", { area: area && { x: area.x, y: area.y, width: area.width, height: area.height } }),
  onMaximizeButton: (listener) => on("maximize-button", listener),
};
