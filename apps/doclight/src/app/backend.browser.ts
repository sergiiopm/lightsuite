/**
 * The backend without the app, for `npm run dev` in a browser and Playwright.
 *
 * Paths are names. `open("51-proposal-en.docx")` reads `src-tauri/fixtures/51-proposal-en.json`,
 * made with `docx2json` (see the README there); text files come from `apps/doclight/samples`.
 * What is saved stays in memory and can be opened again. Tests drive it with `window.doclight`:
 *
 *   await page.evaluate(() => window.doclight.failNext("saveDocx", "changedOnDisk"));
 *   await page.evaluate(() => window.doclight.files.get("a.docx"));
 */
import type { DocumentParts, MediaInfo } from "@/model/document";
import type {
  Backend, ButtonArea, DocumentFormat, DocxContent, DocxFile, DrawnObject, FileChange, Guest, Held, KeptObject, OpenedFile, RecentFile, Recovery, SavedFile, TextContent, WindowInfo,
} from "./backend";
import { BackendError, type ErrorCode } from "./backend.error";
import { dialogFilters } from "./backend.filters";
import { mediaIds } from "./media";

const FIXTURES = "/src-tauri/fixtures";

type Listener<T> = (value: T) => unknown;
class Signal<T> {
  readonly listeners = new Set<Listener<T>>();
  on = (listener: Listener<T>) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  emit = (value: T) => this.listeners.forEach((listener) => listener(value));
}

interface Open {
  path: string | null;
  format: DocumentFormat;
  /** Fixture the document came from, to find its images. */
  fixture: string;
  media: Map<string, string>;
  /** Images it was opened with. */
  known: Set<string>;
}

/** A document between two pages, as text. A test takes it from `sent` of one and gives it to `receive` of the other. */
interface Sent {
  to: string;
  /** If the mouse took it to a new window. */
  held?: Held;
  id: string;
  content: string;
  document: Pick<Open, "path" | "format" | "fixture"> & { known: string[] };
}

export interface BrowserControls {
  /** Everything saved, by path. */
  files: Map<string, DocxContent | TextContent | Uint8Array>;
  /** What the next dialogs answer, in order. Without it a file input is shown, or the suggested name is used. */
  dialogs: (string | string[] | null)[];
  /** Commands the interface called, for example "minimize" or "openExternal https://…". */
  log: string[];
  /** Words that `checkWord` does not know, with their suggestions. */
  misspelled: Map<string, string[]>;
  /** Fonts that this PC does not have. */
  missingFonts: Set<string>;
  /** Draws an object. Without it, as with one that cannot be drawn, the grey boxes stay. */
  draw: ((object: KeptObject) => DrawnObject | null) | null;
  /** Fonts whose file the browser refuses. */
  brokenFonts: Set<string>;
  failNext(method: keyof Backend, code: ErrorCode): void;
  /** The next call never answers. `?silent=findFonts` in the address does it from the start. */
  silence(method: keyof Backend): void;
  /** As if the files were opened from Explorer. */
  openFiles(paths: string[]): void;
  changeOnDisk(change: FileChange): void;
  requestClose(): Promise<boolean>;
  /** What went to other windows. */
  sent: Sent[];
  /** As if another window sent it. Before the page begins, `doclight-arrivals` of the storage has them. */
  receive(sent: Sent): void;
  /** The other windows there are. */
  setWindows(others: WindowInfo[]): void;
  /** Another window asks for this one with a document in it. */
  showDocument(id: string): void;
  /** Another window is over the bar of this one, or not any more. */
  bring(guest: Guest | null): void;
  /** This window was let go over the bar of another one. */
  join(to: string): void;
  /** Where the tabs of other windows can be let go. */
  bar: ButtonArea | null;
}
declare global {
  interface Window {
    doclight?: BrowserControls;
  }
}

const opened = new Map<string, Open>();
const picked = new Map<string, File>();
type Snapshot = Recovery & { content: DocxContent | TextContent; fixture: string };
/** Loading the page again is the crash they are for. */
const SNAPSHOTS = "doclight-snapshots";
const snapshots = new Map<string, Snapshot>(typeof sessionStorage === "undefined" ? [] : JSON.parse(sessionStorage.getItem(SNAPSHOTS) ?? "[]") as [string, Snapshot][]);
function keepSnapshots() {
  try {
    sessionStorage.setItem(SNAPSHOTS, JSON.stringify([...snapshots]));
  } catch {
    // Too large for the browser. It only matters after loading the page again.
  }
}
function dropSnapshot(key: string) {
  if (snapshots.delete(key)) keepSnapshots();
}
const failures = new Map<string, ErrorCode>();
let held: { id: string; document: Open } | null = null;
/** Files to open. `?open=a.docx&open=b.md` in the address gives the first ones. */
const waiting = typeof location === "undefined" ? [] : new URLSearchParams(location.search).getAll("open");
const opening = new Signal<void>();
const changes = new Signal<FileChange>();
const closing = new Signal<void>();
const maximizing = new Signal<boolean>();
const windowing = new Signal<WindowInfo[]>();
const arriving = new Signal<void>();
const showing = new Signal<string>();
const guests = new Signal<Guest | null>();
const joining = new Signal<void>();
let joins: string | null = null;
const WINDOW = "main";
let others: WindowInfo[] = [];
/** The windows made here, with what the mouse holds in them. */
const made: (Held | undefined)[] = [];
const arrivals: Sent[] = typeof sessionStorage === "undefined" ? [] : JSON.parse(sessionStorage.getItem("doclight-arrivals") ?? "[]") as Sent[];
let recent: RecentFile[] = [];
let maximized = false;
let next = 1 + Math.max(0, ...[...snapshots.keys()].map((key) => Number(key.split("-")[1])));

const nameOf = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
const formatOf = (path: string): DocumentFormat => {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "md" || extension === "markdown") return "md";
  if (extension === "txt") return "txt";
  if (["docx", "docm", "dotx"].includes(extension)) return "docx";
  throw new BackendError("unsupportedFormat");
};

function remember(path: string) {
  const folder = path.slice(0, -nameOf(path).length).replace(/[\\/]$/, "");
  recent = [{ path, name: nameOf(path), folder, openedAt: Date.now() }, ...recent.filter((file) => file.path !== path)].slice(0, 20);
}

function register(path: string | null, format: DocumentFormat, fixture = "", parts?: DocumentParts) {
  const id = `browser-${next++}`;
  opened.set(id, { path, format, fixture, media: new Map(), known: new Set(Object.keys(parts?.media ?? {})) });
  return { id, path, name: path ? nameOf(path) : "", access: "write" as const, recovered: false };
}

function entry(id: string): Open {
  const found = opened.get(id);
  if (!found) throw new BackendError("closed");
  return found;
}

async function fetchFile(url: string): Promise<Response> {
  const response = await fetch(url);
  // Vite answers unknown addresses with index.html.
  if (!response.ok || response.headers.get("content-type")?.includes("text/html")) throw new BackendError("notFound", url);
  return response;
}

async function fixtureDocx(name: string, path: string | null): Promise<DocxFile> {
  const { body, parts, preserved } = await (await fetchFile(`${FIXTURES}/${name}.json`)).json();
  return { ...register(path, "docx", name, parts), format: "docx", body, parts, preserved };
}

function textOf(bytes: Uint8Array): TextContent {
  const text = new TextDecoder().decode(bytes);
  return { text: text.replace(/\r\n?/g, "\n"), encoding: "utf-8", eol: text.includes("\r\n") ? "crlf" : "lf" };
}

/** Copied, as Rust would do, so later edits don't change what was saved. */
const copy = <T>(value: T): T => structuredClone(value);

async function read(path: string, target: string | null): Promise<OpenedFile> {
  const format = formatOf(path);
  const saved = files.get(path);
  if (format === "docx") {
    if (saved && "body" in saved) return { ...register(target, "docx", "", saved.parts), format, ...copy(saved), preserved: [] };
    return fixtureDocx(nameOf(path).replace(/\.\w+$/, ""), target);
  }
  if (saved && "text" in saved) return { ...register(target, format), format, ...saved };
  const file = picked.get(path);
  const bytes = file ? await file.arrayBuffer() : await (await fetchFile(`/samples/${encodeURIComponent(nameOf(path))}`)).arrayBuffer();
  return { ...register(target, format), format, ...textOf(new Uint8Array(bytes)) };
}

/** As the engine does: a lost image is an error and never a file without it. */
function checkImages({ known, media }: Open, content: DocxContent | TextContent) {
  if ("body" in content) for (const id of mediaIds(content)) if (!known.has(id) && !media.has(id)) throw new BackendError("missingImage", id);
}

function store(id: string, path: string, content: DocxContent | TextContent): SavedFile {
  const document = entry(id);
  checkImages(document, content);
  files.set(path, copy(content));
  document.path = path;
  dropSnapshot(id);
  remember(path);
  return { path, name: nameOf(path) };
}

function chooseFiles(accept: string, multiple: boolean): Promise<string[]> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept, multiple });
    input.addEventListener("change", () => {
      const chosen = Array.from(input.files ?? []);
      chosen.forEach((file) => picked.set(file.name, file));
      resolve(chosen.map((file) => file.name));
    });
    input.addEventListener("cancel", () => resolve([]));
    input.click();
  });
}

const placeholder = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><path fill="#ddd" d="M0 0h4v3H0z"/></svg>')}`;
const files: BrowserControls["files"] = new Map();
const dialogs: BrowserControls["dialogs"] = [];
const log: string[] = [];

const methods: Backend = {
  isNative: false,

  open: async (path, options) => {
    const same = [...opened].find(([, document]) => document.path === path);
    if (same && !options?.asTemplate) throw new BackendError("alreadyOpen", "", same[0]);
    const file = await read(path, options?.asTemplate ? null : path);
    if (!options?.asTemplate) remember(path);
    return file;
  },
  reload: async (id) => {
    const { path } = entry(id);
    if (!path) throw new BackendError("notFound");
    const file = await read(path, path);
    await methods.close(id);
    return file;
  },
  newDocx: () => fixtureDocx("blank", null),
  newText: async (format) => ({ ...register(null, format), format, text: "", encoding: "utf-8", eol: "crlf" }),
  saveDocx: async (id, path, content) => store(id, path, content),
  saveText: async (id, path, content) => store(id, path, content),
  exportText: async (path, content) => {
    files.set(path, copy(content));
    return { path, name: nameOf(path) };
  },
  close: async (id) => {
    if (id !== held?.id) opened.get(id)?.media.forEach((url) => URL.revokeObjectURL(url));
    opened.delete(id);
    dropSnapshot(id);
  },

  mediaUrl: (id, mediaId) => {
    const document = opened.get(id);
    return document?.media.get(mediaId) ?? (document?.fixture ? `${FIXTURES}/media/${document.fixture}/${nameOf(mediaId)}` : placeholder);
  },
  relativeImageUrl: () => placeholder,
  addMedia: async (id, bytes) => {
    const document = entry(id);
    const mime = await imageType(bytes);
    const blob = new Blob([bytes.slice().buffer], { type: mime });
    const bitmap = await createImageBitmap(blob).catch(() => null);
    const info: MediaInfo = { id: `word/media/added${next++}.${mime.split("/")[1]}`, mime, width: bitmap?.width, height: bitmap?.height };
    document.media.set(info.id, URL.createObjectURL(blob));
    return info;
  },

  copyParts: async (from, to, ids) => {
    const target = entry(to);
    const source = opened.get(from) ?? (held?.id === from ? held.document : undefined);
    return Promise.all(ids.map(async (id) => {
      if (source?.format !== "docx") return null;
      if (/\/media\/[^/]+$/.test(id)) {
        const url = source.media.get(id) ?? (source.fixture && source.known.has(id) ? `${FIXTURES}/media/${source.fixture}/${nameOf(id)}` : null);
        return url ? methods.addMedia(to, new Uint8Array(await (await fetch(url)).arrayBuffer())).catch(() => null) : null;
      }
      const added = id.replace(/\d*(\.\w+)$/, `${next++}$1`);
      target.known.add(added);
      return { id: added, mime: "application/xml" };
    }));
  },
  holdCopied: async (id) => void (held = { id, document: entry(id) }),
  drawObjects: async (id, objects) => {
    entry(id);
    return objects.map((object) => controls.draw?.(object) ?? null);
  },
  drawingRules: async () => ({ style: "", faces: "" }),
  // Here the images are files with an address of their own.
  holdPrinted: async () => {},

  readFile: async (path) => {
    const saved = files.get(path);
    if (saved instanceof Uint8Array) return saved;
    const file = picked.get(path);
    if (!file) throw new BackendError("notFound", path);
    return new Uint8Array(await file.arrayBuffer());
  },
  pickOpen: async (options = {}) => {
    const answer = dialogs.shift();
    if (answer !== undefined) return answer === null ? [] : [answer].flat();
    const extensions = dialogFilters(options.type ?? "documents").flatMap((filter) => filter.extensions);
    return chooseFiles(extensions.map((extension) => `.${extension}`).join(), options.multiple ?? false);
  },
  pickSave: async ({ suggested }) => {
    const answer = dialogs.shift();
    return answer === undefined ? suggested : ([answer].flat()[0] ?? null);
  },
  pickFolder: async () => [dialogs.shift() ?? null].flat()[0] ?? null,
  existing: async (paths) => paths.filter((path) => files.has(path)),
  droppedPaths: async (dropped) =>
    Array.from(dropped, (file) => {
      picked.set(file.name, file);
      return file.name;
    }),

  recentFiles: async () => recent,
  forgetRecent: async (path) => void (recent = recent.filter((file) => file.path !== path)),
  clearRecent: async () => void (recent = []),

  saveSnapshot: async (id, title, content) => {
    const { path, format, fixture } = entry(id);
    checkImages(entry(id), content);
    snapshots.set(id, { key: id, format, path, name: title, savedAt: Date.now(), content: copy(content), fixture });
    keepSnapshots();
  },
  discardSnapshot: async (id) => dropSnapshot(id),
  recoveries: async () =>
    [...snapshots.values()]
      .filter(({ key }) => !opened.has(key))
      .map(({ key, format, path, name, savedAt }) => ({ key, format, path, name, savedAt })),
  openRecovery: async (key) => {
    const found = snapshots.get(key);
    if (!found) throw new BackendError("notFound");
    dropSnapshot(key);
    const file = { ...register([...opened.values()].some(({ path }) => path && path === found.path) ? null : found.path, found.format, found.fixture, "body" in found.content ? found.content.parts : undefined), name: found.name, recovered: true, format: found.format, ...found.content };
    return (found.format === "docx" ? { ...file, preserved: [] } : file) as OpenedFile;
  },
  discardRecovery: async (key) => dropSnapshot(key),

  region: async () => ({ country: /-([A-Z]{2})$/.exec(navigator.language)?.[1] ?? "", language: navigator.language }),
  installedFonts: async () => ["Arial", "Calibri", "Cambria", "Consolas", "Courier New", "Georgia", "Segoe UI", "Times New Roman", "Verdana"],
  /** `?missingFont=Calibri` in the address opens the page without that font, and `?brokenFont=Calibri` with a file that is not one. */
  findFonts: async (names) => names.map((name) => {
    const isBroken = controls.brokenFonts.has(name);
    return { name, installed: !isBroken && !controls.missingFonts.has(name), faces: isBroken ? [{ url: "data:font/ttf;base64,AAEAAA==", bold: false, italic: false, line: 1.2 }] : [] };
  }),
  checkWord: async (word) => (controls.misspelled.has(word) ? { suggestions: controls.misspelled.get(word)! } : null),
  addToDictionary: async (word) => void controls.misspelled.delete(word),
  openExternal: async (url) => {
    if (!/^(https?:|mailto:|tel:)/i.test(url)) throw new BackendError("blockedLink", url);
  },
  showInFolder: async () => {},
  showNotices: async () => {},
  print: async () => window.print(),
  exportPdf: async (path) => ({ path, name: nameOf(path) }),

  ready: async () => {},
  startupFiles: async () => waiting.splice(0),
  onOpenFiles: opening.on,
  onFileChanged: changes.on,

  window: WINDOW,
  onWindows: (listener) => {
    listener([{ label: WINDOW, title: document.title }, ...others]);
    return windowing.on(listener);
  },
  openWindow: async (held) => `w${made.push(held) + 1}`,
  giveUpWindow: async () => {},
  sendDocument: async (id, content, to) => {
    const { path, format, fixture, known } = entry(id);
    controls.sent.push({ to, held: made[Number(to.slice(1)) - 2], id, content: JSON.stringify(content), document: { path, format, fixture, known: [...known] } });
    opened.delete(id);
  },
  takeDocument: async () => {
    const next = arrivals.shift();
    if (!next) return null;
    const { document: { known, ...rest }, id, content } = next;
    opened.set(id, { ...rest, known: new Set(known), media: new Map() });
    return JSON.parse(content) as unknown;
  },
  documentArrived: async () => true,
  documentRefused: async (id) => void opened.delete(id),
  onDocumentSent: arriving.on,
  showDocument: async () => others.length > 0,
  onShowDocument: showing.on,
  setBar: async (area) => void (controls.bar = area && { x: area.x, y: area.y, width: area.width, height: area.height }),
  onGuest: guests.on,
  guestShown: async () => {},
  onJoin: joining.on,
  takeJoin: async () => {
    const to = joins;
    joins = null;
    return to;
  },
  joinEnded: async () => {},

  setTitle: async (title) => void (document.title = title),
  /** `?product=Doclight Beta` in the address tries another build. */
  product: async () => ({ name: new URLSearchParams(location.search).get("product") ?? "Doclight", version: "1.2.3" }),
  minimize: async () => {},
  toggleMaximize: async () => maximizing.emit((maximized = !maximized)),
  drag: async () => {},
  requestClose: async () => void (await controls.requestClose()),
  onCloseRequested: (listener) => closing.on(listener),
  onMaximizedChange: (listener) => {
    listener(maximized);
    return maximizing.on(listener);
  },
  setMaximizeButton: async () => {},
  onMaximizeButton: () => () => {},
};

/** Resolves true if the window would have closed. */
async function requestClose(): Promise<boolean> {
  const answers = await Promise.all([...closing.listeners].map((listener) => listener()));
  return answers.every(Boolean);
}

async function imageType(bytes: Uint8Array): Promise<string> {
  const head = Array.from(bytes.subarray(0, 12), (byte) => String.fromCharCode(byte)).join("");
  if (head.startsWith("\x89PNG")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("GIF8")) return "image/gif";
  if (head.startsWith("BM")) return "image/bmp";
  if (head.startsWith("RIFF") && head.endsWith("WEBP")) return "image/webp";
  if (new TextDecoder().decode(bytes.subarray(0, 1024)).includes("<svg")) return "image/svg+xml";
  throw new BackendError("unsupportedImage");
}

const named = (parameter: string) => new Set(new URLSearchParams(typeof location === "undefined" ? "" : location.search).getAll(parameter));
const silent = named("silent");
const controls: BrowserControls = {
  files,
  dialogs,
  log,
  misspelled: new Map(),
  missingFonts: named("missingFont"),
  draw: null,
  brokenFonts: named("brokenFont"),
  failNext: (method, code) => void failures.set(method, code),
  silence: (method) => void silent.add(method),
  openFiles(paths) {
    waiting.push(...paths);
    opening.emit();
  },
  changeOnDisk: changes.emit,
  requestClose,
  sent: [],
  receive(sent) {
    arrivals.push(sent);
    arriving.emit();
  },
  setWindows(next) {
    others = next;
    windowing.emit([{ label: WINDOW, title: document.title }, ...others]);
  },
  showDocument: showing.emit,
  bring: guests.emit,
  join(to) {
    joins = to;
    joining.emit();
  },
  bar: null,
};

/** The methods above, logged and able to fail on demand. Those that return a value at once are left as they are. */
const IMMEDIATE = new Set(["mediaUrl", "relativeImageUrl"]);
export const browser = Object.fromEntries(
  Object.entries(methods).map(([name, method]) => {
    if (typeof method !== "function" || name.startsWith("on") || IMMEDIATE.has(name)) return [name, method];
    return [
      name,
      async (...args: unknown[]) => {
        log.push([name, ...args.filter((arg) => typeof arg === "string")].join(" "));
        if (silent.delete(name)) return new Promise(() => {});
        const failure = failures.get(name);
        if (failure) {
          failures.delete(name);
          throw new BackendError(failure);
        }
        return (method as (...args: unknown[]) => unknown)(...args);
      },
    ];
  }),
) as unknown as Backend;

if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) window.doclight = controls;
