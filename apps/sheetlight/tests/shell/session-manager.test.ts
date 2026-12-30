import { describe, expect, it, vi } from "vitest";
import type { EngineEventListener } from "@/engine/contract";
import { SessionManager } from "@/hooks/session-manager";
import { windowTitle } from "@/hooks/workbook-session";
import { setup } from "./helpers";

describe("SessionManager: documents", () => {
  it("starts with one untitled workbook", async () => {
    const { manager } = await setup();
    expect(manager.sessions).toHaveLength(1);
    const session = manager.active!;
    expect(session.fileName).toBe("Libro1.xlsx");
    expect(session.isPristine()).toBe(true);
    expect(windowTitle(session.meta.get())).toBe("Libro1.xlsx — Sheetlight");
  });

  it("numbers new workbooks like Excel and reuses free numbers", async () => {
    const { manager } = await setup();
    await manager.newWorkbook();
    await manager.newWorkbook();
    expect(manager.sessions.map((s) => s.fileName)).toEqual(["Libro1.xlsx", "Libro2.xlsx", "Libro3.xlsx"]);
    await manager.close(manager.sessions[1].id);
    await manager.newWorkbook();
    expect(manager.sessions.map((s) => s.fileName)).toEqual(["Libro1.xlsx", "Libro3.xlsx", "Libro2.xlsx"]);
  });

  it("opening a file replaces a pristine workbook and re-activates already open files", async () => {
    const { manager, engine, hooks } = await setup();
    engine.files.set("C:\\datos\\ventas.csv", "a;b\n1;2");
    const first = await manager.openPath("C:\\datos\\ventas.csv");
    expect(manager.sessions).toHaveLength(1);
    expect(manager.active).toBe(first);
    expect(first?.fileName).toBe("ventas.csv");
    expect(hooks.used).toEqual(["C:\\datos\\ventas.csv"]);
    await manager.newWorkbook();
    const again = await manager.openPath("c:/DATOS/ventas.csv");
    expect(again).toBe(first);
    expect(manager.active).toBe(first);
    expect(engine.opened).toHaveLength(1);
  });

  it("rejects unsupported files with a Spanish message", async () => {
    const { manager, hooks } = await setup();
    expect(await manager.openPath("C:\\notas.docx")).toBeNull();
    expect(hooks.errors[0]).toContain('"notas.docx"');
  });

  it("opens queued paths in order", async () => {
    const { manager, engine } = await setup();
    engine.files.set("C:\\a.csv", "1");
    engine.files.set("C:\\b.csv", "2");
    await manager.openPaths(["C:\\a.csv", "C:\\b.csv"]);
    expect(manager.sessions.map((s) => s.fileName)).toEqual(["a.csv", "b.csv"]);
    expect(manager.active?.fileName).toBe("b.csv");
  });

  it("passes CSV defaults when opening CSV files", async () => {
    const { engine, manager, hooks } = await setup();
    hooks.csvDefaults = () => ({ delimiter: ";" });
    engine.files.set("C:\\x.csv", "1");
    await manager.openPath("C:\\x.csv");
    expect(engine.opened[0].options).toEqual({ csv: { delimiter: ";" } });
  });

  it("opens browser files through openBytes", async () => {
    const { manager, files } = await setup(false);
    files.browserFiles = [{ name: "datos.csv", bytes: new TextEncoder().encode("x,y\n1,2") }];
    await manager.open();
    expect(manager.active?.fileName).toBe("datos.csv");
    expect(manager.active?.source.kind).toBe("bytes");
  });

  it("cycles and moves tabs", async () => {
    const { manager } = await setup();
    await manager.newWorkbook();
    await manager.newWorkbook();
    const [a, b, c] = manager.sessions;
    manager.cycle(1);
    expect(manager.active).toBe(a);
    manager.cycle(-1);
    expect(manager.active).toBe(c);
    manager.move(a.id, c.id);
    expect(manager.sessions).toEqual([b, c, a]);
  });
});

describe("SessionManager: dirty state, save and close", () => {
  it("tracks dirty/undo state from engine events and apply results", async () => {
    const { manager } = await setup();
    const session = manager.active!;
    await manager.apply(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "5" }] }]);
    expect(session.info.dirty).toBe(true);
    expect(session.info.canUndo).toBe(true);
    expect(windowTitle(session.meta.get())).toBe("• Libro1.xlsx — Sheetlight");
    await manager.undo(session);
    expect(session.info.canRedo).toBe(true);
  });

  it("saves new workbooks through Guardar como and remembers the path", async () => {
    const { manager, files, engine, hooks } = await setup();
    const session = manager.active!;
    await manager.apply(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "1" }] }]);
    files.savePath = null;
    expect(await manager.save(session)).toBe(false);
    files.savePath = "C:\\Docs\\Presupuesto.xlsx";
    expect(await manager.save(session)).toBe(true);
    expect(engine.saved).toEqual([{ path: "C:\\Docs\\Presupuesto.xlsx", format: "xlsx" }]);
    expect(session.info.dirty).toBe(false);
    expect(session.fileName).toBe("Presupuesto.xlsx");
    expect(hooks.used).toContain("C:\\Docs\\Presupuesto.xlsx");
    // Ctrl+S again writes in place.
    await manager.save(session);
    expect(engine.saved).toHaveLength(2);
  });

  it("saves legacy .xls through Guardar como with an .xlsx suggestion", async () => {
    const { manager, files, engine } = await setup();
    engine.files.set("C:\\viejo.xls", "1");
    const session = (await manager.openPath("C:\\viejo.xls"))!;
    let suggested = "";
    files.pickSavePath = async (name) => {
      suggested = name;
      return null;
    };
    await manager.save(session);
    expect(suggested).toBe("C:\\viejo.xlsx");
  });

  it("asks again when the name says a format that it does not write", async () => {
    const { manager, files, engine } = await setup();
    const suggested: string[] = [];
    const answers = ["C:\\Mis.datos\\ventas.txt", "C:\\Mis.datos\\ventas.xls", "C:\\Mis.datos\\ventas", "C:\\Mis.datos\\ventas.xlsx"];
    files.pickSavePath = async (name) => {
      suggested.push(name);
      return answers.shift() ?? null;
    };
    expect(await manager.saveAs(manager.active!)).toBe(true);
    expect(suggested.slice(1)).toEqual(Array(3).fill("C:\\Mis.datos\\ventas.xlsx"));
    expect(engine.saved).toEqual([{ path: "C:\\Mis.datos\\ventas.xlsx", format: "xlsx" }]);
  });

  it("asks before a CSV that does not hold the workbook, which stays unsaved", async () => {
    const { manager, files, engine, hooks } = await setup();
    const session = manager.active!;
    await manager.apply(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "=1+1" }] }]);
    engine.answer = (path, options) => {
      const asked = options.format === "csv" && !options.agreed?.includes("losses");
      return options.format === "csv" ? { path, format: "csv", lost: ["formulas", "sheets"], question: asked ? "losses" : null, attached: false } : null;
    };
    files.savePath = "C:\\out.csv";

    let saving = manager.saveAs(session);
    await vi.waitFor(() => expect(manager.question.get()).not.toBeNull());
    expect(manager.question.get()!.text).toContain("fórmulas");
    manager.question.get()!.answer(null);
    expect(await saving).toBe(false);

    saving = manager.saveAs(session);
    await vi.waitFor(() => expect(manager.question.get()).not.toBeNull());
    manager.question.get()!.answer("go");
    expect(await saving).toBe(true);
    expect(manager.question.get()).toBeNull();
    expect(session.info.dirty).toBe(true);
    expect(session.info.path).toBeNull();
    expect(hooks.infos[0]).toContain("out.csv");

    // The other button goes to an Excel workbook.
    saving = manager.saveAs(session);
    await vi.waitFor(() => expect(manager.question.get()).not.toBeNull());
    files.savePath = "C:\\out.xlsx";
    manager.question.get()!.answer("excel");
    expect(await saving).toBe(true);
    expect(engine.saved.at(-1)).toEqual({ path: "C:\\out.xlsx", format: "xlsx" });
    expect(session.info.dirty).toBe(false);
  });

  it("asks before overwriting a file that another program changed", async () => {
    const { manager, files, engine } = await setup();
    engine.files.set("C:\\a.csv", "1");
    const session = (await manager.openPath("C:\\a.csv"))!;
    engine.answer = (path, options) =>
      path === "C:\\a.csv" && !options.agreed?.includes("changed") ? { path, format: options.format, lost: [], question: "changed", attached: false } : null;
    let saving = manager.save(session);
    await vi.waitFor(() => expect(manager.question.get()).not.toBeNull());
    files.savePath = "C:\\b.csv";
    manager.question.get()!.answer("apart");
    expect(await saving).toBe(true);
    expect(session.info.path).toBe("C:\\b.csv");

    saving = manager.save(session);
    expect(await saving).toBe(true);
    expect(manager.question.get()).toBeNull();
  });

  it("asks before closing a dirty tab and honours the answer", async () => {
    const { manager, files } = await setup();
    const session = manager.active!;
    await manager.apply(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "1" }] }]);
    await manager.requestClose(session.id);
    expect(manager.pending.get()).toEqual({ sessionId: session.id, closeWindow: false });
    await manager.confirmPending("cancel");
    expect(manager.sessions).toContain(session);
    await manager.requestClose(session.id);
    files.savePath = "C:\\x.xlsx";
    await manager.confirmPending("save");
    expect(manager.sessions).not.toContain(session);
    // Without workbooks the window shows how to open one.
    expect(manager.sessions).toHaveLength(0);
    expect(manager.active).toBeNull();
  });

  it("walks every unsaved workbook before closing the window", async () => {
    const { manager, hooks } = await setup();
    const a = manager.active!;
    const b = (await manager.newWorkbook())!;
    for (const s of [a, b]) await manager.apply(s, [{ type: "setCells", sheet: s.activeSheet, cells: [{ row: 0, col: 0, input: "1" }] }]);
    expect(await manager.requestCloseWindow()).toBe(false);
    expect(manager.pending.get()?.sessionId).toBe(a.id);
    await manager.confirmPending("discard");
    expect(manager.pending.get()?.sessionId).toBe(b.id);
    expect(hooks.destroyed).toBe(0);
    await manager.confirmPending("discard");
    expect(hooks.destroyed).toBe(1);
  });

  it("puts what is being typed in its cell before closing or saving", async () => {
    const { manager, files, hooks } = await setup();
    const session = manager.active!;
    let editing = true;
    const type = () => {
      editing = true;
      session.editor = {
        isEditing: () => editing,
        cancel: () => undefined,
        propose: () => undefined,
        commit: () => {
          editing = false;
          void manager.applyEdit(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "typed" }] }]);
          return true;
        },
      };
    };
    type();
    expect(manager.unsettled).toBe(true);
    expect(await manager.requestCloseWindow()).toBe(false);
    expect(manager.pending.get()).toEqual({ sessionId: session.id, closeWindow: true });
    expect(hooks.destroyed).toBe(0);
    await manager.confirmPending("cancel");

    files.savePath = "C:\\x.xlsx";
    await manager.save(session);
    type();
    await manager.requestClose(session.id);
    expect(manager.pending.get()).toEqual({ sessionId: session.id, closeWindow: false });
  });

  it("offers what a previous run left unsaved, and opens it unsaved", async () => {
    const { manager, engine } = await setup();
    const left = [{ key: "a", path: "C:\\ventas.csv", savedAt: 0 }, { key: "b", path: null, savedAt: 0 }];
    const discarded: string[] = [];
    engine.recoveries = async () => left;
    engine.discardRecovery = async (key?: string) => void discarded.push(key!);
    engine.openRecovery = async () => ({ ...(await engine.newDocument()), dirty: true });
    const answer = async (choice: string | null) => {
      const done = manager.recover();
      await vi.waitFor(() => expect(manager.question.get()).not.toBeNull());
      expect(manager.question.get()!.text).toContain("ventas.csv");
      manager.question.get()!.answer(choice);
      await done;
    };
    await answer(null);
    expect([manager.sessions.length, discarded]).toEqual([1, []]);
    await answer("recover");
    expect(manager.sessions.map((s) => s.info.dirty)).toEqual([true, true]);
    await answer("discard");
    expect(discarded).toEqual(["a", "b"]);
  });

  it("says when what is typed may not give the result of Excel", async () => {
    const { manager, hooks, engine } = await setup();
    const session = manager.active!;
    const apply = engine.apply.bind(engine);
    engine.apply = async (...args) => ({ ...(await apply(...args)), doubtful: ["COUNTIF"] });
    await manager.applyEdit(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "=COUNTIF(A1:A9,\"<>x\")" }] }]);
    expect(hooks.infos.join()).toContain("CONTAR.SI");
  });

  it("closes the window directly when nothing is dirty", async () => {
    const { manager, hooks } = await setup();
    expect(await manager.requestCloseWindow()).toBe(true);
    expect(hooks.destroyed).toBe(1);
  });
});

describe("WorkbookSession: sheets and selection", () => {
  it("keeps the last selection of each sheet", async () => {
    const { manager } = await setup();
    const session = manager.active!;
    const first = session.activeSheet;
    const result = await manager.apply(session, [{ type: "addSheet", name: "Datos" }]);
    const second = result!.created[0];
    session.selection.set({ ...session.selection.get(), active: { row: 4, col: 2 }, anchor: { row: 4, col: 2 }, ranges: [{ r0: 4, c0: 2, r1: 4, c1: 2 }] });
    await manager.setActiveSheet(session, second);
    expect(session.activeSheet).toBe(second);
    expect(session.selection.get().sheet).toBe(second);
    expect(session.selection.get().active).toEqual({ row: 0, col: 0 });
    await manager.setActiveSheet(session, first);
    expect(session.selection.get().active).toEqual({ row: 4, col: 2 });
  });

  it("keeps the zoom per sheet", async () => {
    const { manager } = await setup();
    const session = manager.active!;
    const first = session.activeSheet;
    const second = (await manager.apply(session, [{ type: "addSheet" }]))!.created[0];
    session.setViewport({ topLeft: { row: 10, col: 0 }, zoom: 1.5 });
    expect(session.zoom.get()).toBe(1.5);
    await manager.setActiveSheet(session, second);
    expect(session.zoom.get()).toBe(1);
    await manager.setActiveSheet(session, first);
    expect(session.zoom.get()).toBe(1.5);
    expect(session.viewFor(first).topLeft).toEqual({ row: 10, col: 0 });
  });

  it("follows sheet list changes and falls back when the active sheet is deleted", async () => {
    const { manager } = await setup();
    const session = manager.active!;
    const first = session.activeSheet;
    const second = (await manager.apply(session, [{ type: "addSheet", name: "B" }]))!.created[0];
    expect(session.info.sheets.map((s) => s.name)).toEqual(["Hoja1", "B"]);
    await manager.setActiveSheet(session, second);
    await manager.apply(session, [{ type: "deleteSheet", sheet: second }]);
    expect(session.activeSheet).toBe(first);
    expect(session.selection.get().sheet).toBe(first);
  });

  it("applies selection hints from apply results", async () => {
    const { manager } = await setup();
    const session = manager.active!;
    const engine = manager.engine;
    const original = engine.apply.bind(engine);
    engine.apply = async (doc, ops) => ({
      ...(await original(doc, ops)),
      selection: { sheet: session.activeSheet, ranges: [{ r0: 2, c0: 1, r1: 5, c1: 3 }], active: { row: 2, col: 1 } },
    });
    await manager.apply(session, [{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 2, col: 1, input: "x" }] }]);
    expect(session.selection.get().ranges).toEqual([{ r0: 2, c0: 1, r1: 5, c1: 3 }]);
    expect(session.selection.get().active).toEqual({ row: 2, col: 1 });
  });

  it("reports engine errors in Spanish and leaves state intact", async () => {
    const { manager, hooks } = await setup();
    const session = manager.active!;
    expect(await manager.apply(session, [{ type: "renameSheet", sheet: session.activeSheet, name: "a/b" }])).toBeNull();
    expect(hooks.errors).toEqual(["El nombre de la hoja no puede contener \\ / ? * [ ] :"]);
  });

  it("tracks CSV loading progress", async () => {
    const { manager } = await setup();
    const session = manager.active!;
    session.handleEvent({ type: "loadProgress", doc: session.doc, rowsLoaded: 500, bytesRead: 50, bytesTotal: 100, done: false, error: null });
    expect(session.load.get()).toMatchObject({ rowsLoaded: 500, bytesRead: 50 });
    session.handleEvent({ type: "loadProgress", doc: session.doc, rowsLoaded: 1000, bytesRead: 100, bytesTotal: 100, done: true, error: null });
    expect(session.load.get()).toBeNull();
    session.handleEvent({ type: "backendChanged", doc: session.doc, backend: "csv" });
    expect(session.info.backend).toBe("csv");
  });

  it("knows how the loading of a CSV ended before its tab was there", async () => {
    const { engine, files, hooks } = await setup();
    let tell: EngineEventListener = () => undefined;
    engine.subscribe = (listener) => { tell = listener; return () => undefined; };
    const manager = new SessionManager(engine, files, hooks);
    const open = engine.openDocument.bind(engine);
    let error: string | null = null;
    engine.openDocument = async (path, options) => {
      const info = await open(path, options);
      tell({ type: "loadProgress", doc: info.doc, rowsLoaded: 2, bytesRead: 7, bytesTotal: 7, done: true, error });
      return { ...info, loading: true };
    };
    engine.files.set("C:\\a.csv", "a;b\n1;2");
    engine.files.set("C:\\b.csv", "a;b\n1;2");
    const session = (await manager.openPath("C:\\a.csv"))!;
    expect(session.load.get()).toBeNull();
    expect(session.info.loading).toBe(false);
    // Also with other options, which is another workbook in the same tab.
    await manager.reopenCsv(session, { delimiter: "," });
    expect(session.load.get()).toBeNull();
    // What went wrong is said.
    error = "No se ha podido leer";
    expect((await manager.openPath("C:\\b.csv"))!.load.get()).toMatchObject({ rowsLoaded: 2, done: true, error });
  });
});
