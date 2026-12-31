/**
 * Everything the interface asks from the system. In the app it calls the Rust side
 * (`src-tauri`); in a plain browser it runs on JSON fixtures, for development and
 * Playwright (see `backend.browser.ts`).
 *
 *   const file = await backend.open(path);
 *   if (file.format === "docx") show(file.body, file.parts);
 *   await backend.saveDocx(file.id, path, { body, parts });
 *
 * Every call rejects with a `BackendError`. Its `code` says what to do next, and
 * `describeError` gives the text to show.
 */
import { registerMessages, translate } from "@/app/i18n";
import type { FontSource } from "@/editor/core/styles/font-faces";
import type { DocumentParts, MediaInfo, NodeJson, OpenedDocument } from "@/model/document";
import { browser } from "./backend.browser";
import { BackendError, type ErrorCode } from "./backend.error";
import { native } from "./backend.native";

export type DocumentFormat = "docx" | "md" | "txt";
export type TextEncoding = "utf-8" | "utf-8-bom" | "utf-16le" | "utf-16be" | "windows-1252";
export type LineEnding = "crlf" | "lf" | "cr";

/** A document open in the backend. Use `id` in every later call and `close` it with its tab. */
export interface DocumentFile {
  id: string;
  /** Null until it is saved for the first time. */
  path: string | null;
  /** File name with its extension, empty when never saved. */
  name: string;
  /** `inUse`: another program has it locked, usually Word. Both others can still be saved elsewhere. */
  access: "write" | "readOnly" | "inUse";
  /** Comes from a recovery snapshot, so it has unsaved changes. */
  recovered: boolean;
}
export interface DocxFile extends DocumentFile, OpenedDocument {
  format: "docx";
}
export interface TextFile extends DocumentFile, TextContent {
  format: "md" | "txt";
}
export type OpenedFile = DocxFile | TextFile;

export interface DocxContent {
  body: NodeJson;
  parts: DocumentParts;
}
export interface TextContent {
  /** Lines are separated by "\n", whatever the file uses. */
  text: string;
  encoding: TextEncoding;
  eol: LineEnding;
}

export interface SaveOptions {
  /** Save even if the file changed on disk since it was read (after asking). */
  overwrite?: boolean;
}
export interface SavedFile {
  path: string;
  name: string;
}

export interface RecentFile {
  path: string;
  name: string;
  /** Folder, for the second line of the list. */
  folder: string;
  /** Milliseconds since 1970. */
  openedAt: number;
}

/** Unsaved work left by a session that did not end well. */
export interface Recovery {
  key: string;
  format: DocumentFormat;
  /** Null for a document that was never saved. */
  path: string | null;
  name: string;
  savedAt: number;
}

/** An object that a document keeps as XML, to draw it. */
export interface KeptObject {
  xml: string;
  links: unknown;
  /** The attributes of a shape. Then `xml` and `links` do not count. */
  shape?: Record<string, unknown>;
  /** Letters and numbers, different for each one: what the drawing finds by its id begins with it. */
  name: string;
}
export interface DrawnObject {
  html: string;
  width: number;
  height: number;
  /** Kinds of what is left as an empty box. */
  lacks: string[];
  /** Kinds of what is drawn, but simpler than Word does. */
  simpler?: string[];
  /** Fonts that this PC does not have. */
  fonts: string[];
}

export interface FileChange {
  id: string;
  kind: "changed" | "removed";
}

export interface WindowInfo {
  label: string;
  /** Name of the document it shows. */
  title: string;
}
/** Of a page, in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/** A window that the mouse has by its tab: where, and the name of its document. */
export interface Held extends Point {
  name: string;
}
/** A window that the mouse has over the bar of this one. */
export interface Guest {
  name: string;
  /** The pointer, in this page. */
  x: number;
  /** Where the pointer has the tab, which has the same place in every page when it is the only one. */
  held: number;
  /** Another number each time that one comes in. */
  turn: number;
  /** The button is up, and its document comes. */
  dropped: boolean;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}
export interface OpenDialog {
  /** `documents` (default): .docx, .md and .txt. `images`: what a document can hold. */
  type?: "documents" | "images" | "docx" | FileFilter[];
  multiple?: boolean;
}
export interface SaveDialog {
  /** Suggested name or full path. Its extension selects the filter. */
  suggested: string;
  /** Formats offered. By default .docx, .md and .txt. */
  formats?: (DocumentFormat | "pdf")[];
}

/** Area of the maximize button in CSS pixels, as `getBoundingClientRect` gives it. */
export interface ButtonArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Unlisten = () => void;

export interface Product {
  name: string;
  version: string;
}

export interface Backend {
  /** False in the browser fallback. */
  readonly isNative: boolean;

  // Documents
  /** `asTemplate` opens a copy with no path. Rejects with `alreadyOpen` and its `documentId` if a tab has it. */
  open(path: string, options?: { asTemplate?: boolean }): Promise<OpenedFile>;
  /**
   * Reads the file again, for one that another program changed. The result has another
   * `id` and replaces the document, whose unsaved changes are lost. If it rejects, the
   * document stays open as it was.
   */
  reload(id: string): Promise<OpenedFile>;
  newDocx(): Promise<DocxFile>;
  newText(format: "md" | "txt"): Promise<TextFile>;
  /**
   * Saves and makes `path` the document's file. The ids in `body` and `parts` stay valid.
   * Rejects with `missingImage`, and writes nothing, if an image is not in the package.
   */
  saveDocx(id: string, path: string, content: DocxContent, options?: SaveOptions): Promise<SavedFile>;
  saveText(id: string, path: string, content: TextContent, options?: SaveOptions): Promise<SavedFile>;
  /** Writes a text file that is not an open document, for example an export to Markdown. */
  exportText(path: string, content: TextContent): Promise<SavedFile>;
  /** Forgets the document and its recovery snapshot. */
  close(id: string): Promise<void>;

  // Media of a .docx
  /** Address for `<img src>` or `fetch`. Always the same for one image. */
  mediaUrl(id: string, mediaId: string): string;
  /** Address of an image referenced by a Markdown file, relative to its folder. */
  relativeImageUrl(id: string, source: string): string;
  /** Any PNG, JPEG, GIF, BMP, TIFF, SVG, WebP or metafile. Rejects with `unsupportedImage` otherwise. */
  addMedia(id: string, bytes: Uint8Array): Promise<MediaInfo>;

  /**
   * Brings images, charts, diagrams and embedded files of a document to another, with all the parts they need.
   * Gives them in order as they are there, or null for what cannot come. The document they come from has to be
   * open, or be the one of the last `holdCopied`.
   */
  copyParts(from: string, to: string, ids: string[]): Promise<(MediaInfo | null)[]>;
  /** Something of this document was copied: what it needs has to be there to paste it, even once it is closed. */
  holdCopied(id: string): Promise<void>;
  /** The images of this document have an address even once it is closed, until it is called with null. */
  holdPrinted(id: string | null): Promise<void>;

  /** Draws objects of a document, in order. Null for one that cannot be drawn. */
  drawObjects(id: string, objects: KeptObject[], language: string): Promise<(DrawnObject | null)[]>;
  /** Rules for all the drawings, and those for fonts of Windows that a browser does not find by their name. */
  drawingRules(): Promise<{ style: string; faces: string }>;

  // Files outside the open documents. `readFile`, `exportText` and `exportPdf` only take paths that came
  // from a dialog, a drop, the command line or the recent files, or right inside a folder that was picked.
  // Others reject with `accessDenied`.
  readFile(path: string): Promise<Uint8Array>;
  pickOpen(options?: OpenDialog): Promise<string[]>;
  pickSave(options: SaveDialog): Promise<string | null>;
  pickFolder(): Promise<string | null>;
  /** Those that already exist, as they were given. Ask before writing over them. */
  existing(paths: string[]): Promise<string[]>;
  /** Paths of files dropped on the window, in order. Take them inside the `drop` handler. */
  droppedPaths(files: FileList | File[]): Promise<string[]>;

  // Recent files. Opening and saving add to the list.
  recentFiles(): Promise<RecentFile[]>;
  forgetRecent(path: string): Promise<void>;
  clearRecent(): Promise<void>;

  // Recovery
  /** Keeps unsaved work in case the app or the PC stops. Call it a few seconds after an edit. */
  saveSnapshot(id: string, title: string, content: DocxContent | TextContent): Promise<void>;
  /** Drops the snapshot, for example after undoing back to the saved state. Saving and closing do it too. */
  discardSnapshot(id: string): Promise<void>;
  recoveries(): Promise<Recovery[]>;
  openRecovery(key: string): Promise<OpenedFile>;
  discardRecovery(key: string): Promise<void>;

  // System
  /** Country chosen in Windows ("ES", or "" if unknown) and language of its menus ("es-ES"). */
  region(): Promise<{ country: string; language: string }>;
  /** Font family names, sorted. */
  installedFonts(): Promise<string[]>;
  /** Where each of these fonts is: in Windows, among those Office keeps for itself, or nowhere on this PC. */
  findFonts(names: string[]): Promise<FontSource[]>;
  /**
   * Null if the word is well written, otherwise up to five suggestions, the best first.
   * `language` is the tag of the text ("es-ES"); without it, or if Windows cannot check
   * it, the language of the user. Takes a few milliseconds.
   */
  checkWord(word: string, language?: string): Promise<{ suggestions: string[] } | null>;
  /** Adds the word to the dictionary of the user, which other programs share. */
  addToDictionary(word: string, language?: string): Promise<void>;
  /** Opens http, https, mailto and tel links outside the app. Others reject with `blockedLink`. */
  openExternal(url: string): Promise<void>;
  showInFolder(path: string): Promise<void>;
  /** Opens the licenses of the libraries Doclight uses, a text file that comes with the installed app. */
  showNotices(): Promise<void>;
  /** Opens the print dialog for the page as `@media print` leaves it. Ends when the dialog closes. */
  print(): Promise<void>;
  /** Writes the page as `@media print` leaves it. Paper size and margins come from CSS `@page`. */
  exportPdf(path: string): Promise<SavedFile>;

  // Startup
  /** Shows the window. Call it once the first screen is painted. */
  ready(): Promise<void>;
  /** The files that wait to be opened, those of the start and those of later ones. Each one is given once. */
  startupFiles(): Promise<string[]>;
  /** There are more files in `startupFiles`, from a later start. */
  onOpenFiles(listener: () => void): Unlisten;
  onFileChanged(listener: (change: FileChange) => void): Unlisten;

  // Windows. Each one has its documents, and all of them are the same program.
  /** What tells this window from the others. */
  readonly window: string;
  /** Called at once and whenever one opens, closes or shows another document. This one is there too. */
  onWindows(listener: (windows: WindowInfo[]) => void): Unlisten;
  /**
   * Opens a window for a document that `sendDocument` gives it later, and answers with its label. `held` is for a tab
   * that the mouse pulls out: the point of the new page where the pointer has to be. The window follows it until the
   * button is up.
   */
  openWindow(held?: Held): Promise<string>;
  /** That document does not go, and the window closes. */
  giveUpWindow(label: string): Promise<void>;
  /**
   * Gives an open document to another window. `content` is all that its page needs to go on with it. Ends when it is
   * there, and then the document is of that window. If it rejects, it is still of this one.
   */
  sendDocument(id: string, content: unknown, to: string): Promise<void>;
  /** What another window sent, one at a time, and null when there is no more. A new window waits here for its first one. */
  takeDocument(): Promise<unknown>;
  /** What was taken is on the page. False if it took so long that the document is again where it was. */
  documentArrived(id: string): Promise<boolean>;
  /** What was taken cannot be shown, and goes back. */
  documentRefused(id: string): Promise<void>;
  onDocumentSent(listener: () => void): Unlisten;
  /** Goes to the window that has the document. False if none has it. */
  showDocument(id: string): Promise<boolean>;
  /** Another window asks this one to show one of its documents. */
  onShowDocument(listener: (id: string) => void): Unlisten;
  /** Where the tabs of other windows can be let go, and null while they cannot. Send it again when it moves. */
  setBar(area: ButtonArea | null): Promise<void>;
  /** At each move of a window that the mouse has over the bar, and null when it goes away or its document does not come. */
  onGuest(listener: (guest: Guest | null) => void): Unlisten;
  /** Its tab is in the bar, so its window is not needed in sight. */
  guestShown(): Promise<void>;
  /** The mouse let go of this window over the bar of another one. */
  onJoin(listener: () => void): Unlisten;
  /** The window that this one has to give its document to, once, and null if there is none. */
  takeJoin(): Promise<string | null>;
  /** This window is not going away: its document did not go, or there are others. */
  joinEnded(): Promise<void>;

  // Window
  /** `document` is its name alone, for the other windows. */
  setTitle(title: string, document: string): Promise<void>;
  /** From the build configuration. */
  product(): Promise<Product>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  /** The mouse, whose button is down, moves the window from now on. It has it by this point of the page, though it is already a bit further. */
  drag(held: Held): Promise<void>;
  /** Same as the close button: goes through `onCloseRequested`. */
  requestClose(): Promise<void>;
  /** Return false to keep the window open. Without a listener it closes. */
  onCloseRequested(listener: () => boolean | Promise<boolean>): Unlisten;
  /** Called at once and on every change. */
  onMaximizedChange(listener: (maximized: boolean) => void): Unlisten;
  /**
   * Where the maximize button is, so Windows can offer Snap Layouts on it. Send it
   * again when it moves. The button gets no mouse events of its own: paint its state
   * with `onMaximizeButton`. Drag areas use the `data-tauri-drag-region` attribute.
   */
  setMaximizeButton(area: ButtonArea | null): Promise<void>;
  onMaximizeButton(listener: (state: "idle" | "hover" | "pressed") => void): Unlisten;
}

export { BackendError, type ErrorCode } from "./backend.error";

const es: Record<ErrorCode, string> = {
  notFound: "No se encuentra el archivo o la carpeta. Puede que se haya movido o eliminado.",
  inUse: "Otro programa tiene abierto el archivo. Ciérralo allí o guarda una copia con otro nombre.",
  readOnly: "El archivo es de solo lectura. Guarda una copia con otro nombre.",
  accessDenied: "No tienes permiso para usar esta ubicación. Elige otra carpeta.",
  diskFull: "No queda espacio en el disco. El archivo anterior sigue intacto.",
  copyKept: "El archivo no se ha podido guardar con su nombre. Todo su contenido está en {path}.",
  changedOnDisk: "Otro programa ha cambiado el archivo desde que lo abriste.",
  alreadyOpen: "El documento ya está abierto.",
  passwordProtected: "El documento está protegido con contraseña. Quítasela en Word para abrirlo aquí.",
  legacyFormat: "Es un documento de Word 97-2003 (.doc). Guárdalo como .docx en Word para abrirlo aquí.",
  notDocx: "El archivo no es un documento de Word, aunque su nombre lo indique.",
  damaged: "El documento está dañado y no se puede leer.",
  tooLarge: "El documento es demasiado grande para abrirlo.",
  unsupportedFormat: "Doclight abre archivos .docx, .md y .txt. Abre este en su programa y guárdalo en uno de esos formatos.",
  unsupportedImage: "Este archivo no es una imagen que el documento pueda guardar.",
  missingImage: "Falta una de las imágenes del documento. Quítala o vuelve a insertarla.",
  notEncodable: "Algunos caracteres no existen en la codificación del archivo. Guárdalo en UTF-8 para no perderlos.",
  blockedLink: "Este tipo de enlace no se abre por seguridad.",
  closed: "El documento ya está cerrado.",
  unknown: "Algo ha fallado.",
};
const en: Record<ErrorCode, string> = {
  notFound: "The file or folder can't be found. It may have been moved or deleted.",
  inUse: "Another program has the file open. Close it there or save a copy with another name.",
  readOnly: "The file is read-only. Save a copy with another name.",
  accessDenied: "You don't have permission to use this location. Choose another folder.",
  diskFull: "The disk is full. The previous file is intact.",
  copyKept: "The file could not be saved under its name. All its content is in {path}.",
  changedOnDisk: "Another program changed the file since you opened it.",
  alreadyOpen: "The document is already open.",
  passwordProtected: "The document is password protected. Remove the password in Word to open it here.",
  legacyFormat: "This is a Word 97-2003 document (.doc). Save it as .docx in Word to open it here.",
  notDocx: "The file is not a Word document, whatever its name says.",
  damaged: "The document is damaged and can't be read.",
  tooLarge: "The document is too large to open.",
  unsupportedFormat: "Doclight opens .docx, .md and .txt files. Open this one in its own program and save it in one of those formats.",
  unsupportedImage: "This file is not an image the document can store.",
  missingImage: "One of the images of the document is missing. Remove it or insert it again.",
  notEncodable: "Some characters don't exist in the file's encoding. Save it as UTF-8 to keep them.",
  blockedLink: "This kind of link is not opened, for safety.",
  closed: "The document is already closed.",
  unknown: "Something went wrong.",
};
declare module "@/app/i18n" {
  interface Messages {
    backend: typeof es;
  }
}
registerMessages("backend", { es, en });

/** Text for the user, in the current language. Unknown errors include the technical detail. */
export function describeError(error: unknown): string {
  if (!(error instanceof BackendError)) return `${translate("backend.unknown")} ${error instanceof Error ? error.message : String(error)}`;
  const text = translate(`backend.${error.code}`, { path: error.message });
  return error.code === "unknown" && error.message !== "unknown" ? `${text} ${error.message}` : text;
}

export const isNative = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const backend: Backend = isNative ? native : browser;
