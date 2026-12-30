import { getLanguage, t } from "@/app/i18n";
import {
  EngineError,
  type ApplyResult,
  type CsvOptions,
  type DocumentInfo,
  type EngineEvent,
  type EngineOp,
  type OpenOptions,
  type SaveFormat,
  type SaveQuestion,
  type SaveResult,
  type WorkbookEngine,
} from "@/engine/contract";
import type { SheetId } from "@/engine/types";
import { functionName } from "@/editor/language";
import { refuseLong } from "@/editor/limits";
import { csvSaveOptions } from "@/files/csv";
import { currentLocale } from "@/lib/locale";
import { featureLabel, joinList } from "@/files/fidelity";
import { getFileName, getFormatFromPath, samePath } from "@/files/path";
import type { FileGateway, PickedFile } from "@/hooks/file-gateway";
import { createStore, type Store } from "@/hooks/store";
import { WorkbookSession, sessionFileName, type OpenSource } from "@/hooks/workbook-session";

/**
 * Owns the open documents (workbook tabs): new / open / close / save / save
 * as, the unsaved-changes flow (tab close and window close), routing of
 * engine events to sessions, and the `apply` wrapper every mutation goes
 * through (dirty/undo state, selection hints, Spanish errors).
 *
 * Framework independent; React reads `state` and `pending` with `useStore`.
 */

export interface SessionsState {
  readonly sessions: ReadonlyArray<WorkbookSession>;
  readonly activeId: string | null;
}

export interface PendingClose {
  readonly sessionId: string;
  /** Closing the whole window (walks every unsaved document). */
  readonly closeWindow: boolean;
}

/** A question to the user in the middle of something. `answer` gets the id of a choice, or null. */
export interface Question {
  readonly title: string;
  readonly text: string;
  /** In the order of the buttons. The last one is the recommended one. */
  readonly choices: ReadonlyArray<{ readonly id: string; readonly label: string; readonly danger?: boolean }>;
  readonly answer: (choice: string | null) => void;
}

export interface SessionManagerHooks {
  /** `about` is what failed, when it can be tried again. */
  onError(message: string, about?: string): void;
  /** What had failed is right now. */
  onSettled?(about: string): void;
  onInfo(message: string): void;
  /** A workbook has changed. */
  onChange?(): void;
  /** A document was opened from or saved to `path` (recent files). */
  onPathUsed?(path: string): void;
  /** Really closes the native window (after the unsaved-changes walk). */
  destroyWindow?(): Promise<void>;
  /** CSV defaults from settings (null fields = auto-detect). */
  csvDefaults?(): Partial<CsvOptions>;
  /** Delimiter for CSV saves. */
  csvSaveDelimiter?(): CsvOptions["delimiter"];
}

/** How long closing the window waits for the engine (ms). */
const ENGINE_PATIENCE = 4000;

/** User-facing message for anything thrown by the engine or the platform. */
export function errorMessage(error: unknown, fallback = t("msg.unexpected")): string {
  if (error instanceof EngineError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

function nextUntitled(sessions: ReadonlyArray<WorkbookSession>): number {
  const used = new Set(sessions.filter((s) => !s.info.path).map((s) => s.meta.get().untitled));
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

function withExtension(name: string, ext: string): string {
  const dot = name.lastIndexOf(".");
  // The point may be of a folder.
  return `${dot > Math.max(name.lastIndexOf("\\"), name.lastIndexOf("/")) + 1 ? name.slice(0, dot) : name}.${ext}`;
}

/** What changes neither the cells nor their place. A column can grow by itself after typing. */
const LOOKS = /^(set(RowHeights|ColWidths|Style|Borders|Hidden|Frozen|ShowGridLines|ActiveSheet)|fitColumn|copyFormat)$/;

export class SessionManager {
  readonly state: Store<SessionsState> = createStore<SessionsState>({ sessions: [], activeId: null });
  readonly pending: Store<PendingClose | null> = createStore<PendingClose | null>(null);

  readonly question: Store<Question | null> = createStore<Question | null>(null);

  private openQueue: Promise<unknown> = Promise.resolve();
  /** How far the workbooks that have no tab yet are loaded. A small CSV ends before the answer that opens it arrives. */
  private readonly early = new Map<DocumentInfo["doc"], EngineEvent>();
  private readonly skippedOnClose = new Set<string>();
  private allowWindowClose = false;
  private readonly unsubscribe: () => void;

  constructor(
    readonly engine: WorkbookEngine,
    private readonly files: FileGateway,
    private readonly hooks: SessionManagerHooks,
  ) {
    this.unsubscribe = engine.subscribe((event) => {
      const session = this.state.get().sessions.find((s) => s.doc === event.doc);
      if (session) session.handleEvent(event);
      else if (event.type === "loadProgress") this.early.set(event.doc, event);
    });
  }

  dispose(): void {
    this.unsubscribe();
  }

  get sessions(): ReadonlyArray<WorkbookSession> {
    return this.state.get().sessions;
  }

  get active(): WorkbookSession | null {
    const { sessions, activeId } = this.state.get();
    return sessions.find((s) => s.id === activeId) ?? null;
  }

  byId(id: string): WorkbookSession | undefined {
    return this.sessions.find((s) => s.id === id);
  }

  /** True when closing the window would lose work. */
  get anyDirty(): boolean {
    return this.sessions.some((s) => s.info.dirty);
  }

  // ----- tabs --------------------------------------------------------------

  activate(id: string): void {
    if (!this.byId(id) || !this.leave(id)) return;
    this.state.update((state) => ({ ...state, activeId: id }));
  }

  /** Enters what is being typed in the active workbook before another takes its place. */
  private leave(next: string): boolean {
    const { active } = this;
    if (!active || active.id === next || !active.editor?.isEditing()) return true;
    return active.editor.commit("none");
  }

  cycle(step: 1 | -1): void {
    const { sessions, activeId } = this.state.get();
    if (sessions.length < 2) return;
    const index = sessions.findIndex((s) => s.id === activeId);
    this.activate(sessions[(index + step + sessions.length) % sessions.length].id);
  }

  move(id: string, overId: string): void {
    const sessions = [...this.sessions];
    const from = sessions.findIndex((s) => s.id === id);
    const to = sessions.findIndex((s) => s.id === overId);
    if (from === -1 || to === -1 || from === to) return;
    const [moved] = sessions.splice(from, 1);
    sessions.splice(to, 0, moved);
    this.state.update((state) => ({ ...state, sessions }));
  }

  private addSession(session: WorkbookSession, replacePristine: boolean): void {
    const { sessions, activeId } = this.state.get();
    const active = sessions.find((s) => s.id === activeId);
    if (replacePristine && active && active.isPristine() && !active.editor?.isEditing()) {
      this.state.set({ sessions: sessions.map((s) => (s === active ? session : s)), activeId: session.id });
      void this.engine.closeDocument(active.doc).catch(() => undefined);
      return;
    }
    this.state.set({ sessions: [...sessions, session], activeId: this.leave(session.id) ? session.id : activeId });
  }

  private createSession(info: DocumentInfo, source: OpenSource): WorkbookSession {
    const session = new WorkbookSession(this.engine, info, info.path ? 0 : nextUntitled(this.sessions), source);
    this.catchUp(session);
    return session;
  }

  /** Tells a tab what was said of its workbook before it was there. */
  private catchUp(session: WorkbookSession): void {
    const event = this.early.get(session.doc);
    this.early.delete(session.doc);
    if (event) session.handleEvent(event);
  }

  // ----- new / open ----------------------------------------------------------

  async newWorkbook(): Promise<WorkbookSession | null> {
    try {
      const info = await this.engine.newDocument();
      const session = this.createSession(info, { kind: "new" });
      this.addSession(session, false);
      return session;
    } catch (error) {
      this.hooks.onError(errorMessage(error, t("msg.createFailed")));
      return null;
    }
  }

  /** Makes sure at least one workbook is open (start-up). */
  async ensureOne(): Promise<void> {
    if (this.sessions.length === 0) await this.newWorkbook();
  }

  /** Opens files one after another so tabs keep the requested order. */
  openPaths(paths: ReadonlyArray<string>): Promise<void> {
    const run = paths.reduce<Promise<unknown>>((queue, path) => queue.then(() => this.openPath(path)), this.openQueue);
    this.openQueue = run.catch(() => undefined);
    return this.openQueue.then(() => undefined);
  }

  async openPath(path: string, options?: OpenOptions): Promise<WorkbookSession | null> {
    const existing = this.sessions.find((s) => s.info.path && samePath(s.info.path, path));
    if (existing) {
      this.activate(existing.id);
      return existing;
    }
    const name = getFileName(path);
    if (!getFormatFromPath(path)) {
      this.hooks.onError(t("msg.supported", { name }));
      return null;
    }
    try {
      const info = await this.engine.openDocument(path, this.openOptions(path, options));
      const session = this.createSession(info, { kind: "path", path });
      this.addSession(session, true);
      this.hooks.onPathUsed?.(path);
      return session;
    } catch (error) {
      this.hooks.onError(t("msg.openFailedName", { name, error: errorMessage(error, "") }).trim());
      return null;
    }
  }

  /** Browser dev path: the picked files' bytes go to `engine.openBytes`. */
  async openFiles(files: ReadonlyArray<PickedFile>): Promise<void> {
    for (const file of files) {
      if (!getFormatFromPath(file.name)) {
        this.hooks.onError(t("msg.supported", { name: file.name }));
        continue;
      }
      try {
        const info = await this.engine.openBytes(file.name, file.bytes, this.openOptions(file.name));
        this.addSession(this.createSession(info, { kind: "bytes", name: file.name, bytes: file.bytes }), true);
      } catch (error) {
        this.hooks.onError(t("msg.openFailedName", { name: file.name, error: errorMessage(error, "") }).trim());
      }
    }
  }

  /** "Abrir": native dialog in the desktop app, file input in the browser. */
  async open(): Promise<void> {
    try {
      if (this.files.native) await this.openPaths(await this.files.pickOpenPaths());
      else await this.openFiles(await this.files.pickBrowserFiles());
    } catch (error) {
      this.hooks.onError(errorMessage(error, t("msg.openFailed")));
    }
  }

  /** Offers the changes that a previous run left unsaved. */
  async recover(): Promise<void> {
    const found = await this.engine.recoveries().catch(() => []);
    if (!found.length) return;
    const time = new Intl.DateTimeFormat(getLanguage(), { dateStyle: "short", timeStyle: "short" });
    const names = found.map(({ path, savedAt }) => `${path ? `"${getFileName(path)}"` : t("msg.recoverNew")} (${time.format(savedAt)})`);
    const choice = await this.ask({
      title: t("dlg.recoverTitle"),
      text: t("dlg.recoverText", { list: joinList(names) }),
      choices: [{ id: "discard", label: t("dlg.discardRecovery"), danger: true }, { id: "recover", label: t("dlg.recover") }],
    });
    if (choice === "discard") await Promise.all(found.map(({ key }) => this.engine.discardRecovery(key).catch(() => undefined)));
    if (choice !== "recover") return;
    for (const { key, path } of found) {
      const name = path ? getFileName(path) : t("msg.recoverNew");
      try {
        const info = await this.engine.openRecovery(key);
        this.addSession(this.createSession(info, info.path ? { kind: "path", path: info.path } : { kind: "new" }), true);
        if (path && !info.path) this.hooks.onInfo(t("msg.recoveredApart", { name }));
      } catch (error) {
        this.hooks.onError(t("msg.openFailedName", { name, error: errorMessage(error, "") }).trim());
      }
    }
  }

  private openOptions(name: string, options?: OpenOptions): OpenOptions | undefined {
    if (options) return options;
    if (getFormatFromPath(name) !== "csv") return undefined;
    const defaults = this.hooks.csvDefaults?.();
    return defaults ? { csv: defaults } : undefined;
  }

  /** Re-opens a CSV with other import options in the same tab (discards edits). */
  async reopenCsv(session: WorkbookSession, csv: Partial<CsvOptions>): Promise<boolean> {
    const source = session.source;
    try {
      let info: DocumentInfo;
      if (source.kind === "path") info = await this.engine.openDocument(source.path, { csv });
      else if (source.kind === "bytes") info = await this.engine.openBytes(source.name, source.bytes, { csv });
      else return false;
      const oldDoc = session.doc;
      session.replaceInfo(info);
      this.catchUp(session);
      await this.engine.closeDocument(oldDoc).catch(() => undefined);
      return true;
    } catch (error) {
      this.hooks.onError(t("msg.reopenFailed", { error: errorMessage(error, "") }).trim());
      return false;
    }
  }

  // ----- save ----------------------------------------------------------------

  /** Ctrl+S. Legacy formats and new workbooks go through "Guardar como". */
  async save(session: WorkbookSession): Promise<boolean> {
    if (!(await session.settle())) return false;
    const { path, sourceFormat } = session.info;
    const format = path ? getFormatFromPath(path) : null;
    if (!path || sourceFormat === "xls" || sourceFormat === "ods" || (format !== "xlsx" && format !== "csv")) {
      return this.saveAs(session);
    }
    return this.write(session, path, format);
  }

  /** Asks one thing at a time. Null when the dialog is closed. */
  ask(question: Omit<Question, "answer">): Promise<string | null> {
    this.question.get()?.answer(null);
    return new Promise((resolve) => {
      this.question.set({ ...question, answer: (choice) => { this.question.set(null); resolve(choice); } });
    });
  }

  async saveAs(session: WorkbookSession, as?: "xlsx"): Promise<boolean> {
    if (!(await session.settle())) return false;
    const current = sessionFileName(session.meta.get());
    const format = as ?? getFormatFromPath(current);
    const suggestedName = !as && (format === "xlsx" || format === "csv") ? current : withExtension(current, "xlsx");
    const suggested = session.info.path && session.info.path !== current ? session.info.path.replace(/[^\\/]+$/, suggestedName) : suggestedName;
    try {
      let target = this.files.native ? await this.files.pickSavePath(suggested, format === "csv" ? "csv" : "xlsx") : suggested;
      // `.xls`, `.txt`…: an Excel workbook with that name would not open. It is asked again, because `name.xlsx` may exist already.
      while (target && !["xlsx", "csv"].includes(getFormatFromPath(target) ?? "")) {
        this.hooks.onInfo(t("msg.saveFormats", { name: getFileName(target) }));
        target = await this.files.pickSavePath(withExtension(target, "xlsx"), "xlsx");
      }
      if (!target) return false;
      return await this.write(session, target, getFormatFromPath(target) === "csv" ? "csv" : "xlsx");
    } catch (error) {
      this.hooks.onError(errorMessage(error, t("msg.saveFailed")), `save ${session.id}`);
      return false;
    }
  }

  private async write(session: WorkbookSession, path: string, format: SaveFormat, agreed: ReadonlyArray<SaveQuestion> = []): Promise<boolean> {
    const name = getFileName(path);
    let result: SaveResult;
    try {
      const saving = this.engine.saveDocument(session.doc, path, {
        format,
        sheet: format === "csv" ? session.activeSheet : undefined,
        csv: format === "csv" ? csvSaveOptions(session.info, this.hooks.csvSaveDelimiter?.() ?? null) : undefined,
        agreed,
      });
      result = await session.track(saving);
    } catch (error) {
      this.hooks.onError(t("msg.saveFailedName", { name, error: errorMessage(error, "") }).trim(), `save ${session.id}`);
      return false;
    }
    if (result.question) return this.beforeWriting(session, result, format, agreed);
    this.hooks.onSettled?.(`save ${session.id}`);
    const sheet = session.info.sheets.find((s) => s.id === session.activeSheet)?.name ?? "";
    if (!result.attached) {
      this.hooks.onInfo(t("msg.csvValues", { name, sheet }));
      return true;
    }
    const sourceFormat = format === "csv" ? "csv" : "xlsx";
    session.patchInfo({ path: result.path, dirty: false, sourceFormat });
    session.source = { kind: "path", path: result.path };
    this.hooks.onPathUsed?.(result.path);
    if (result.lost.length > 0) {
      this.hooks.onInfo(t("msg.savedLost", { name, list: joinList(result.lost.map((feature) => featureLabel(feature, 2))) }));
    }
    return true;
  }

  /** The engine has written nothing, because there is something to decide. */
  private async beforeWriting(session: WorkbookSession, { question, path, lost }: SaveResult, format: SaveFormat, agreed: ReadonlyArray<SaveQuestion>): Promise<boolean> {
    if (!question) return false;
    const name = getFileName(path);
    const sheet = session.info.sheets.find((s) => s.id === session.activeSheet)?.name ?? "";
    const apart = { id: "apart", label: t("dlg.saveApart") };
    const choice = await this.ask({
      changed: { title: t("dlg.changedTitle"), text: t("dlg.changedText", { name }), choices: [{ id: "go", label: t("dlg.overwrite"), danger: true }, apart] },
      losses: {
        title: t("dlg.lossesTitle"),
        text: t("dlg.lossesText", { name, sheet, list: joinList(lost.map((feature) => featureLabel(feature, 2))) }),
        choices: [{ id: "go", label: t("dlg.saveValues") }, { id: "excel", label: t("dlg.saveExcel") }],
      },
      incomplete: { title: t("dlg.incompleteTitle"), text: t("dlg.incompleteText", { name }), choices: [apart] },
    }[question]);
    if (choice === "go") return this.write(session, path, format, [...agreed, question]);
    if (choice === "apart") return this.saveAs(session);
    if (choice === "excel") return this.saveAs(session, "xlsx");
    return false;
  }

  // ----- close -----------------------------------------------------------------

  /** Close button / Ctrl+W: asks first when there are unsaved changes. */
  async requestClose(id: string): Promise<void> {
    const session = this.byId(id);
    if (!session || !(await session.settle())) return;
    if (session.info.dirty) {
      this.activate(id);
      this.pending.set({ sessionId: id, closeWindow: false });
      return;
    }
    await this.close(id);
  }

  async close(id: string): Promise<void> {
    const { sessions, activeId } = this.state.get();
    const index = sessions.findIndex((s) => s.id === id);
    if (index === -1) return;
    const session = sessions[index];
    const remaining = sessions.filter((s) => s.id !== id);
    const nextActive = activeId === id ? remaining[Math.min(index, remaining.length - 1)]?.id ?? null : activeId;
    this.state.set({ sessions: remaining, activeId: nextActive });
    session.grid = null;
    await this.engine.closeDocument(session.doc).catch(() => undefined);
  }

  /**
   * Window close (Tauri `onCloseRequested`). Returns true when the window may
   * close now; otherwise the unsaved-changes dialog was opened.
   */
  async requestCloseWindow(): Promise<boolean> {
    if (this.allowWindowClose) return true;
    // Already asking.
    if (this.pending.get() || this.question.get()) return false;
    const { active } = this;
    if (active && !this.skippedOnClose.has(active.id)) {
      const settled = await Promise.race([active.settle(), new Promise<null>((resolve) => setTimeout(() => resolve(null), ENGINE_PATIENCE))]);
      if (settled === false) return false;
      if (settled === null) {
        // The engine is busy, perhaps for ever: the user decides.
        this.pending.set({ sessionId: active.id, closeWindow: true });
        return false;
      }
    }
    const dirty = this.sessions.find((s) => s.info.dirty && !this.skippedOnClose.has(s.id));
    if (dirty) {
      this.activate(dirty.id);
      this.pending.set({ sessionId: dirty.id, closeWindow: true });
      return false;
    }
    this.allowWindowClose = true;
    // Closing them removes the copies of what was not saved.
    const closed = Promise.all(this.sessions.map((s) => this.engine.closeDocument(s.doc).catch(() => undefined)));
    await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, ENGINE_PATIENCE))]);
    await this.hooks.destroyWindow?.();
    return true;
  }

  /** Answer of the unsaved-changes dialog. */
  async confirmPending(choice: "save" | "discard" | "cancel"): Promise<void> {
    const pending = this.pending.get();
    this.pending.set(null);
    if (!pending || choice === "cancel") {
      this.skippedOnClose.clear();
      return;
    }
    const session = this.byId(pending.sessionId);
    if (session && choice === "save" && !(await this.save(session))) {
      this.skippedOnClose.clear();
      return;
    }
    if (pending.closeWindow) {
      this.skippedOnClose.add(pending.sessionId);
      await this.requestCloseWindow();
    } else {
      await this.close(pending.sessionId);
    }
  }

  // ----- sheets & mutations --------------------------------------------------------

  /** Switches the visible sheet (instant locally) and tells the engine. */
  async setActiveSheet(session: WorkbookSession, sheet: SheetId): Promise<void> {
    if (!session.showSheet(sheet)) return;
    session.pendingActiveSheet = sheet;
    try {
      await this.engine.apply(session.doc, [{ type: "setActiveSheet", sheet }]);
    } catch {
      // Not critical: the shell already shows the sheet.
    } finally {
      if (session.pendingActiveSheet === sheet) session.pendingActiveSheet = null;
    }
  }

  /** Every mutation goes through here: one call = one undo step. */
  async apply(session: WorkbookSession, ops: ReadonlyArray<EngineOp>): Promise<ApplyResult | null> {
    if (ops.length === 0) return null;
    if (ops.some((op) => !LOOKS.test(op.type))) session.changes += 1;
    return this.run(session, () => this.send(session, ops));
  }

  private async send(session: WorkbookSession, ops: ReadonlyArray<EngineOp>): Promise<ApplyResult> {
    refuseLong(ops);
    return this.engine.apply(session.doc, ops);
  }

  /**
   * Cell editor commits (`EditSessionOptions.onCommit`): one undo step that
   * updates dirty/undo state but ignores the selection hint (the editor has
   * already moved the selection) and rethrows errors so the editor reopens
   * with the Spanish message.
   */
  async applyEdit(session: WorkbookSession, ops: ReadonlyArray<EngineOp> | Promise<ReadonlyArray<EngineOp>>): Promise<ApplyResult | null> {
    let sent: Promise<{ readonly result: Promise<ApplyResult> } | null>;
    session.changes += 1;
    if (!(ops instanceof Promise) && !session.typing) sent = Promise.resolve({ result: this.send(session, ops) });
    else {
      // The entries reach the engine in the order in which they were typed.
      sent = Promise.all([ops, session.typing]).then(([list]) => (list.length ? { result: this.send(session, list) } : null));
      const typing = sent.then(() => undefined, () => undefined).then(() => { if (session.typing === typing) session.typing = null; });
      session.typing = typing;
    }
    return session.track(sent.then((entry) => entry?.result ?? null).then((result) => {
      if (!result) return result;
      this.hooks.onChange?.();
      session.patchInfo({ dirty: result.dirty, canUndo: result.canUndo, canRedo: result.canRedo });
      if (result.doubtful?.length) this.hooks.onInfo(t("msg.doubtful", { count: result.doubtful.length, list: joinList(result.doubtful.map((name) => functionName(name, currentLocale().functions))) }));
      return result;
    }));
  }

  /** Whether closing now could lose something: unsaved changes, or text that is not in its cell yet. */
  get unsettled(): boolean {
    return this.anyDirty || this.sessions.some((session) => session.unsettled);
  }

  async undo(session: WorkbookSession): Promise<ApplyResult | null> {
    session.changes += 1;
    return this.run(session, () => this.engine.undo(session.doc));
  }

  async redo(session: WorkbookSession): Promise<ApplyResult | null> {
    session.changes += 1;
    return this.run(session, () => this.engine.redo(session.doc));
  }

  private async run(session: WorkbookSession, change: () => Promise<ApplyResult>): Promise<ApplyResult | null> {
    try {
      return await session.track(session.after(change).then(async (result) => {
        await this.afterApply(session, result);
        return result;
      }));
    } catch (error) {
      this.hooks.onError(errorMessage(error));
      return null;
    }
  }

  private async afterApply(session: WorkbookSession, result: ApplyResult): Promise<void> {
    this.hooks.onChange?.();
    session.patchInfo({ dirty: result.dirty, canUndo: result.canUndo, canRedo: result.canRedo });
    if (result.lost?.length) this.hooks.onInfo(t("msg.copyWithout", { list: joinList(result.lost.map((feature) => featureLabel(feature, 2))) }));
    if (result.asValues) this.hooks.onInfo(t("msg.asValues", { count: result.asValues }));
    const hint = result.selection;
    if (!hint) return;
    if (hint.sheet !== session.activeSheet) await this.setActiveSheet(session, hint.sheet);
    session.applyHint(hint);
  }
}
