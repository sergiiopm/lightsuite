import { describe, expect, it, vi } from "vitest";
import { MAX_COLS, MAX_ROWS } from "@/engine/types";
import type { GridHandle } from "@/grid/api";
import { browserClipboard } from "@/hooks/clipboard";
import { rangeSelection } from "@/hooks/selection-ops";
import { pickNext } from "@/hooks/actions/find-actions";
import { sortQuick } from "@/hooks/actions/data-actions";
import * as find from "@/hooks/actions/find-actions";
import { controllerSetup } from "./helpers";

const flush = () => new Promise((resolve) => setTimeout(resolve, 5));

function key(k: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; code?: string; target?: EventTarget | null } = {}) {
  let prevented = false;
  return {
    key: k,
    code: mods.code,
    ctrlKey: Boolean(mods.ctrl),
    metaKey: false,
    shiftKey: Boolean(mods.shift),
    altKey: Boolean(mods.alt),
    target: mods.target ?? null,
    defaultPrevented: false,
    preventDefault: () => {
      prevented = true;
    },
    get prevented() {
      return prevented;
    },
  };
}

function fakeGrid(): GridHandle & { marquee: unknown; cursor: string } {
  const grid = {
    marquee: null as unknown,
    cursor: "default",
    focus: () => undefined,
    getCellRect: () => null,
    scrollIntoView: () => undefined,
    getViewport: () => ({ topLeft: { row: 0, col: 0 }, zoom: 1 }),
    setZoom: () => undefined,
    setRefHighlights: () => undefined,
    setReferencePicker: () => undefined,
    setCopyMarquee: (range: unknown) => {
      grid.marquee = range;
    },
    setCursorMode: (mode: string) => {
      grid.cursor = mode;
    },
    measureAutofit: async (cols: ReadonlyArray<number>) => cols.map(() => 100),
    getRangeRect: () => new DOMRectReadOnly(),
    getOverlayHost: () => ({}) as HTMLElement,
    subscribeViewport: () => () => undefined,
  };
  return grid as unknown as GridHandle & { marquee: unknown; cursor: string };
}

describe("format commands", () => {
  it("toggles bold from the active cell state", async () => {
    const { controller, engine, session } = await controllerSetup();
    expect(controller.registry.get("format.bold")?.isActive?.()).toBe(false);
    await controller.runCommand("format.bold");
    expect(engine.lastOps()).toEqual([{ type: "setStyle", sheet: session.activeSheet, ranges: [{ r0: 0, c0: 0, r1: 0, c1: 0 }], patch: { bold: true } }]);
    await controller.refresh();
    expect(controller.registry.get("format.bold")?.isActive?.()).toBe(true);
    await controller.runCommand("format.bold");
    expect(engine.lastOps()[0]).toMatchObject({ patch: { bold: false } });
  });

  it("applies number format presets and decimal steps", async () => {
    const { controller, engine, session } = await controllerSetup();
    await controller.apply([{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "1.5" }] }]);
    await controller.refresh();
    await controller.runCommand("format.decimals.increase");
    expect(engine.lastOps()[0]).toMatchObject({ type: "setStyle", patch: { numFmt: "0.00" } });
    await controller.runCommand("format.numFmt.currency");
    expect(engine.lastOps()[0]).toMatchObject({ patch: { numFmt: '#,##0.00\\ "€"' } });
    await controller.refresh();
    expect(controller.registry.get("format.numFmt.currency")?.isActive?.()).toBe(true);
  });

  it("steps font size and remembers border choices", async () => {
    const { controller, engine } = await controllerSetup();
    await controller.runCommand("format.fontGrow");
    expect(engine.lastOps()[0]).toMatchObject({ patch: { fontSize: 12 } });
    await controller.runCommand("format.borders.thickOuter");
    expect(engine.lastOps()[0]).toMatchObject({ type: "setBorders", preset: "thickOuter", style: "thick" });
    await controller.runCommand("format.borders");
    expect(engine.lastOps()[0]).toMatchObject({ type: "setBorders", preset: "thickOuter", style: "thin" });
  });

  it("merge & center toggles", async () => {
    const { controller, engine, session } = await controllerSetup();
    session.selection.set(rangeSelection(session.activeSheet, { r0: 0, c0: 0, r1: 0, c1: 2 }));
    await controller.runCommand("format.mergeCenter");
    expect(engine.lastOps()[0]).toMatchObject({ type: "merge", mode: "mergeCenter" });
    await controller.refresh();
    await controller.runCommand("format.mergeCenter");
    expect(engine.lastOps()[0]).toMatchObject({ type: "unmerge" });
  });
});

describe("structure and data commands", () => {
  it("Ctrl++ inserts whole rows directly and opens the dialog for cells", async () => {
    const { controller, engine, session } = await controllerSetup();
    session.selection.set(rangeSelection(session.activeSheet, { r0: 2, c0: 0, r1: 3, c1: MAX_COLS - 1 }));
    expect(controller.handleKey(key("+", { ctrl: true, code: "BracketRight" }), "grid")).toBe(true);
    await flush();
    expect(engine.lastOps()).toEqual([{ type: "insertRows", sheet: session.activeSheet, index: 2, count: 2 }]);
    session.selection.set(rangeSelection(session.activeSheet, { r0: 2, c0: 1, r1: 3, c1: 2 }));
    controller.handleKey(key("-", { ctrl: true }), "grid");
    await flush();
    expect(controller.dialog.get()).toEqual({ kind: "deleteCells" });
  });

  it("sorts the list by the active column with a header guess", async () => {
    const { controller, engine, session } = await controllerSetup();
    const sheet = session.activeSheet;
    await controller.apply([
      {
        type: "setCells",
        sheet,
        cells: [
          { row: 0, col: 0, input: "Nombre" },
          { row: 0, col: 1, input: "Importe" },
          { row: 1, col: 0, input: "Ana" },
          { row: 1, col: 1, input: "5" },
          { row: 2, col: 0, input: "Luis" },
          { row: 2, col: 1, input: "3" },
        ],
      },
    ]);
    session.selection.set(rangeSelection(sheet, { r0: 1, c0: 1, r1: 1, c1: 1 }));
    await controller.runCommand("data.sortDesc");
    expect(engine.lastOps()).toEqual([{ type: "sort", sheet, range: { r0: 0, c0: 0, r1: 2, c1: 1 }, keys: [{ col: 1, ascending: false }], hasHeader: true }]);
  });

  /** A list in A1:C4 and, apart from it, another in E1:F3 and a total in A6. */
  async function blocks(first = ["Nombre", "Zona", "Total"]) {
    const all = await controllerSetup();
    const sheet = all.session.activeSheet;
    const put = (row: number, col: number, values: string[]) => values.map((input, i) => ({ row, col: col + i, input }));
    await all.controller.apply([{ type: "setCells", sheet, cells: [
      ...put(0, 0, first), ...put(1, 0, ["Pera", "Norte", "3"]), ...put(2, 0, ["Uva", "Sur", "1"]), ...put(3, 0, ["Kiwi", "Este", "2"]),
      ...put(0, 4, ["x", "9"]), ...put(1, 4, ["y", "8"]), ...put(2, 4, ["z", "7"]), ...put(5, 0, ["Total"]),
    ] }]);
    const select = (r0: number, c0: number, r1 = r0, c1 = c0) => all.session.selection.set(rangeSelection(sheet, { r0, c0, r1, c1 }));
    return { ...all, sheet, select };
  }
  const list = { r0: 0, c0: 0, r1: 3, c1: 2 };

  it("sorts only the list around the cell, not the other blocks of the sheet", async () => {
    const { controller, engine, select } = await blocks();
    select(2, 0);
    await controller.runCommand("data.sortAsc");
    expect(engine.lastOps()).toMatchObject([{ type: "sort", range: list, keys: [{ col: 0, ascending: true }], hasHeader: true }]);
    expect(controller.manager.question.get()).toBeNull();
    expect(controller.notices.get()).toEqual([]);
  });

  it("says that there is nothing to sort or filter in an empty place", async () => {
    const { controller, engine, select } = await blocks();
    const before = engine.lastOps();
    select(20, 20);
    await controller.runCommand("data.sortAsc");
    await controller.runCommand("data.filter");
    expect(engine.lastOps()).toBe(before);
    expect(controller.notices.get()).toHaveLength(1);
  });

  it("asks before it separates some cells from their rows", async () => {
    const { controller, engine, select } = await blocks();
    const before = engine.lastOps();
    const run = async (answer: string | null) => {
      select(1, 0, 3, 0);
      const done = controller.runCommand("data.sortAsc");
      await flush();
      const question = controller.manager.question.get();
      expect(question?.choices.map((c) => c.id)).toEqual(["only", "widen"]);
      expect(question?.text).toContain("A2:A4");
      expect(question?.text).toContain("A1:C4");
      question?.answer(answer);
      await done;
      return engine.lastOps();
    };
    expect(await run(null)).toBe(before);
    expect(await run("widen")).toMatchObject([{ type: "sort", range: list, hasHeader: true }]);
    expect(await run("only")).toMatchObject([{ type: "sort", range: { r0: 1, c0: 0, r1: 3, c1: 0 }, hasHeader: false }]);
  });

  it("does not ask when whole rows of the list are selected", async () => {
    const { controller, engine, select } = await blocks();
    select(1, 0, 3, 2);
    await controller.runCommand("data.sortAsc");
    expect(controller.manager.question.get()).toBeNull();
    expect(engine.lastOps()).toMatchObject([{ type: "sort", range: { r0: 1, c0: 0, r1: 3, c1: 2 } }]);
  });

  it("says which row it took as a header when it is not clear, and changes it", async () => {
    const { controller, engine, sheet, select } = await blocks(["Nombre", "Zona", "Nota"]);
    // All texts: nothing tells the first row from the others.
    await controller.apply([{ type: "setCells", sheet, cells: [1, 2, 3].map((row) => ({ row, col: 2, input: "nota" })) }]);
    select(2, 0);
    await controller.runCommand("data.sortAsc");
    expect(engine.lastOps()).toMatchObject([{ type: "sort", hasHeader: false }]);
    const [notice] = controller.notices.get();
    expect(notice.message).toContain("1");
    await notice.action?.run();
    expect(engine.lastOps()).toMatchObject([{ type: "sort", range: list, hasHeader: true }]);
  });

  it("takes the offer away when something else changes", async () => {
    const { controller, session, sheet, select } = await blocks(["Nombre", "Zona", "Nota"]);
    await controller.apply([{ type: "setCells", sheet, cells: [1, 2, 3].map((row) => ({ row, col: 2, input: "nota" })) }]);
    select(2, 0);
    await controller.runCommand("data.sortAsc");
    expect(controller.notices.get()).toHaveLength(1);
    await controller.manager.applyEdit(session, [{ type: "setCells", sheet, cells: [{ row: 9, col: 9, input: "1" }] }]);
    expect(controller.notices.get()).toEqual([]);
  });

  it("puts the filter on the list of the cell, or on the cells selected", async () => {
    const { controller, engine, sheet, select } = await blocks();
    select(2, 1);
    controller.handleKey(key("L", { ctrl: true, shift: true }), "grid");
    await flush();
    // The engine finds the list, with the row of its header.
    expect(engine.lastOps()).toEqual([{ type: "setAutoFilter", sheet, range: { r0: 2, c0: 1, r1: 2, c1: 1 } }]);
    select(0, 0, 3, 1);
    await controller.runCommand("data.filter");
    expect(engine.lastOps()).toEqual([{ type: "setAutoFilter", sheet, range: { r0: 0, c0: 0, r1: 3, c1: 1 } }]);
  });

  it("Ctrl+D and Ctrl+R copy the first row or column over the rest, or the one before", async () => {
    const { controller, engine, sheet, select } = await blocks();
    const press = async (letter: string) => { controller.handleKey(key(letter, { ctrl: true }), "grid"); await flush(); return engine.lastOps(); };
    select(1, 0, 3, 2);
    expect(await press("d")).toEqual([{ type: "fill", sheet, source: { r0: 1, c0: 0, r1: 1, c1: 2 }, target: { r0: 1, c0: 0, r1: 3, c1: 2 }, copy: true }]);
    expect(await press("r")).toEqual([{ type: "fill", sheet, source: { r0: 1, c0: 0, r1: 3, c1: 0 }, target: { r0: 1, c0: 0, r1: 3, c1: 2 }, copy: true }]);
    select(2, 1);
    expect(await press("d")).toMatchObject([{ source: { r0: 1, r1: 1 }, target: { r0: 2, r1: 2 } }]);
    // A whole column goes as far as the data.
    select(0, 1, MAX_ROWS - 1, 1);
    expect(await press("d")).toMatchObject([{ source: { r0: 0, r1: 0 }, target: { r0: 0, c0: 1, r1: 5, c1: 1 } }]);
    const last = engine.lastOps();
    select(0, 0);
    await press("d");
    expect(await press("r")).toBe(last);
  });

  it("Alt+= writes the totals of several cells, and proposes that of one", async () => {
    const { controller, engine, session, sheet, select } = await blocks();
    await controller.apply([{ type: "setCells", sheet, cells: [1, 2].flatMap((row) => [6, 7].map((col) => ({ row, col, input: String(row * col) }))) }]);
    const proposed: string[] = [];
    session.editor = { isEditing: () => false, commit: () => true, cancel: () => undefined, propose: (_, formula) => { proposed.push(formula); } };
    // On a Spanish keyboard the equals sign is with the shift key.
    const press = async () => { controller.handleKey(key("=", { alt: true, shift: true, code: "Digit0" }), "grid"); await flush(); return engine.lastOps(); };
    select(3, 6, 3, 7);
    const written = [{ type: "setCells", sheet, cells: [{ row: 3, col: 6, input: "=SUM(G2:G3)" }, { row: 3, col: 7, input: "=SUM(H2:H3)" }] }];
    expect(await press()).toEqual(written);
    select(3, 6);
    expect(await press()).toEqual(written);
    select(9, 9);
    await press();
    expect(proposed).toEqual(["=SUM(G2:G3)", "=SUM()"]);
  });

  it("freezes panes at the active cell", async () => {
    const { controller, engine, session } = await controllerSetup();
    session.selection.set(rangeSelection(session.activeSheet, { r0: 1, c0: 1, r1: 1, c1: 1 }));
    await controller.runCommand("view.freezePanes");
    expect(engine.lastOps()).toEqual([{ type: "setFrozen", sheet: session.activeSheet, rows: 1, cols: 1 }]);
    await controller.refresh();
    expect(controller.registry.get("view.freezePanes")?.isActive?.()).toBe(true);
    await controller.runCommand("view.freezePanes");
    expect(engine.lastOps()).toEqual([{ type: "setFrozen", sheet: session.activeSheet, rows: 0, cols: 0 }]);
  });

  it("enables undo/redo from the document state", async () => {
    const { controller, session } = await controllerSetup();
    expect(controller.registry.get("edit.undo")?.isEnabled?.()).toBe(false);
    await controller.apply([{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "1" }] }]);
    expect(controller.registry.get("edit.undo")?.isEnabled?.()).toBe(true);
    await controller.runCommand("edit.undo");
    expect(controller.registry.get("edit.redo")?.isEnabled?.()).toBe(true);
  });
});

describe("sheet commands", () => {
  it("adds a sheet after the active one and shows it", async () => {
    const { controller, session } = await controllerSetup();
    controller.handleKey(key("F11", { shift: true }), "window");
    await flush();
    expect(session.info.sheets.map((s) => s.name)).toEqual(["Hoja1", "Hoja2"]);
    expect(session.activeSheet).toBe(session.info.sheets[1].id);
    controller.handleKey(key("PageUp", { ctrl: true }), "grid");
    await flush();
    expect(session.activeSheet).toBe(session.info.sheets[0].id);
  });

  it("refuses to delete the last visible sheet", async () => {
    const { controller } = await controllerSetup();
    await controller.runCommand("sheet.delete");
    expect(controller.dialog.get()).toBeNull();
    expect(controller.notices.get().at(-1)?.message).toContain("al menos una hoja visible");
  });
});

describe("keyboard routing", () => {
  it("ignores shortcuts typed in text fields except file commands", async () => {
    const { controller } = await controllerSetup();
    const input = { tagName: "INPUT", type: "text", isContentEditable: false } as unknown as EventTarget;
    expect(controller.handleKey(key("b", { ctrl: true, target: input }), "window")).toBe(false);
    const saveAs = key("F12", { target: input });
    expect(controller.handleKey(saveAs, "window")).toBe(true);
    expect(saveAs.prevented).toBe(true);
  });

  it("does not run grid commands while a dialog is open", async () => {
    const { controller } = await controllerSetup();
    controller.openDialog({ kind: "about" });
    expect(controller.handleKey(key("b", { ctrl: true }), "grid")).toBe(false);
  });

  it("lets Escape through when there is nothing to cancel", async () => {
    const { controller } = await controllerSetup();
    const esc = key("Escape");
    expect(controller.handleKey(esc, "grid")).toBe(false);
    expect(esc.prevented).toBe(false);
  });
});

describe("clipboard", () => {
  it("copies to the system clipboard, shows the marquee and pastes the internal clip", async () => {
    const { controller, engine, clipboard, session } = await controllerSetup();
    const grid = fakeGrid();
    controller.attachGrid(session, grid);
    const sheet = session.activeSheet;
    await controller.apply([{ type: "setCells", sheet, cells: [{ row: 0, col: 0, input: "7" }] }]);
    await controller.runCommand("edit.copy");
    expect(clipboard.written[0].text).toBe("7");
    expect(grid.marquee).toEqual({ r0: 0, c0: 0, r1: 0, c1: 0 });
    session.selection.set(rangeSelection(sheet, { r0: 3, c0: 3, r1: 3, c1: 3 }));
    await controller.runCommand("edit.paste");
    expect(engine.lastOps()).toEqual([
      { type: "paste", sheet, target: { r0: 3, c0: 3, r1: 3, c1: 3 }, source: { kind: "internal", clipId: 1, cut: false }, mode: "all" },
    ]);
    // Esc clears the marquee.
    controller.handleKey(key("Escape"), "grid");
    await flush();
    expect(grid.marquee).toBeNull();
  });

  it("pastes external HTML or text when the clipboard changed", async () => {
    const { controller, engine, clipboard } = await controllerSetup();
    await controller.runCommand("edit.copy");
    clipboard.contents = { text: "a\tb", html: "<table><tr><td>a</td><td>b</td></tr></table>" };
    await controller.runCommand("edit.paste");
    expect(engine.lastOps()[0]).toMatchObject({ type: "paste", source: { kind: "html" } });
    controller.handlePasteEvent({ text: "x\r\ny", html: null });
    await flush();
    expect(engine.lastOps()[0]).toMatchObject({ type: "paste", source: { kind: "text", text: "x\r\ny" } });
  });

  it("reads again a clipboard that is busy, and says it when nothing comes", async () => {
    vi.useFakeTimers();
    const item = (html: string, text: string) => ({ types: ["text/html", "text/plain"], getType: async (type: string) => new Blob([type === "text/html" ? html : text]) });
    const answers = [[], [item("", "")], [item("<b>a</b>", "")], [item("<b>a</b>", "a")]];
    let asked = 0;
    vi.stubGlobal("navigator", { clipboard: { read: async () => answers[Math.min(asked++, answers.length - 1)], readText: async () => "" } });
    const soon = async <T>(work: Promise<T>) => { await vi.runAllTimersAsync(); return work; };
    try {
      expect(await soon(browserClipboard.read())).toEqual({ html: "<b>a</b>", text: "a" });
      expect(asked).toBe(4);
      answers.splice(0, 4, [item("", "")]);
      expect(await soon(browserClipboard.read())).toEqual({ html: "", text: "" });
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
    const { controller, engine, clipboard, session } = await controllerSetup();
    await controller.apply([{ type: "setCells", sheet: session.activeSheet, cells: [{ row: 0, col: 0, input: "7" }] }]);
    await controller.runCommand("edit.copy");
    const before = engine.batches.length;
    for (const paste of [() => controller.paste("values"), () => controller.paste("all"), () => controller.paste("all", { text: "", html: "" })]) {
      clipboard.contents = { text: "", html: "" };
      controller.notices.set([]);
      await paste();
      expect(controller.notices.get()).toHaveLength(1);
    }
    // Our old copy is not what was asked for.
    expect(engine.batches).toHaveLength(before);
    // The event of Ctrl+V came empty, and the clipboard is free now.
    clipboard.contents = { text: "x", html: null };
    controller.handlePasteEvent({ text: "", html: "" });
    await flush();
    expect(engine.lastOps()[0]).toMatchObject({ type: "paste", source: { kind: "text", text: "x" } });
  });

  it("does not paste in another place than the one it was asked for", async () => {
    const { controller, engine, clipboard, session } = await controllerSetup();
    const sheet = session.activeSheet;
    const cell = (row: number) => rangeSelection(sheet, { r0: row, c0: 0, r1: row, c1: 0 });
    const set = (input: string) => controller.manager.applyEdit(session, [{ type: "setCells", sheet, cells: [{ row: 0, col: 0, input }] }]);
    let free = () => {};
    clipboard.read = () => new Promise((resolve) => { free = () => resolve({ text: "x", html: null }); });
    const pastes = () => engine.batches.flat().filter((op) => op.type === "paste").length;
    let editing = false;
    session.editor = { isEditing: () => editing, commit: () => true, propose: () => {}, cancel: () => {} };
    const moves: Record<string, () => unknown> = {
      content: () => set("typed"),
      undo: () => controller.manager.undo(session),
      editing: () => { editing = true; },
      workbook: () => controller.manager.newWorkbook(),
    };
    for (const [name, move] of Object.entries(moves)) {
      session.selection.set(cell(0));
      controller.notices.set([]);
      const pasted = controller.paste("values");
      await move();
      free();
      await pasted;
      expect(pastes(), name).toBe(0);
      expect(controller.notices.get().map((one) => one.message), name).toEqual([expect.stringMatching(/No se ha pegado nada/)]);
      editing = false;
    }
    // In the same place, once, although it is asked for several times. The width of a column does not matter.
    controller.manager.activate(session.id);
    session.selection.set(cell(0));
    controller.notices.set([]);
    const several = [controller.paste("values"), controller.paste("values")];
    await controller.apply([{ type: "setColWidths", sheet, cols: [0], size: 90 }]);
    free();
    await Promise.all(several);
    expect(pastes()).toBe(1);
    expect(controller.notices.get()).toEqual([]);
  });

  it("pastes where it was asked for when the selection has gone on, and leaves it there", async () => {
    const { controller, engine, session } = await controllerSetup();
    const sheet = session.activeSheet;
    let free = () => {};
    Object.assign(engine, { clipboardSpreadsheet: () => new Promise((resolve) => { free = () => resolve("<Workbook/>"); }) });
    engine.nextResult = { selection: { sheet, ranges: [{ r0: 0, c0: 0, r1: 0, c1: 0 }], active: { row: 0, col: 0 } } };
    controller.handleKey(key("v", { ctrl: true }), "grid");
    controller.handlePasteEvent({ text: "1", html: '<style>td {mso-number-format:"0"}</style><table><tr><td>1</td></tr></table>' });
    await flush();
    const below = rangeSelection(sheet, { r0: 1, c0: 0, r1: 1, c1: 0 });
    session.selection.set(below);
    free();
    await flush();
    expect(engine.lastOps()[0]).toMatchObject({ type: "paste", target: { r0: 0, c0: 0 }, source: { spreadsheet: "<Workbook/>" } });
    expect(session.selection.get()).toEqual(below);
    expect(controller.notices.get()).toEqual([]);
  });

  it("does not answer a Ctrl+V twice when its event comes late", async () => {
    const { controller, engine, clipboard } = await controllerSetup();
    clipboard.contents = { text: "x", html: null };
    controller.handleKey(key("v", { ctrl: true }), "grid");
    await flush();
    controller.handlePasteEvent({ text: "x", html: null });
    await flush();
    expect(engine.batches.flat().filter((op) => op.type === "paste")).toHaveLength(1);
    // An event that never came takes nothing from the next key. Shift+Insert reads by itself.
    controller.handleKey(key("v", { ctrl: true }), "grid");
    await flush();
    const insert = key("Insert", { shift: true });
    clipboard.contents = { text: "y", html: null };
    controller.handleKey(insert, "grid");
    await flush();
    expect(insert.prevented).toBe(true);
    expect(engine.lastOps()[0]).toMatchObject({ source: { kind: "text", text: "y" } });
    controller.handleKey(key("v", { ctrl: true }), "grid");
    controller.handlePasteEvent({ text: "z", html: null });
    await flush();
    expect(engine.lastOps()[0]).toMatchObject({ source: { kind: "text", text: "z" } });
  });

  it("asks for the values of Excel for what it has read by itself", async () => {
    const { controller, engine, clipboard } = await controllerSetup();
    Object.assign(engine, { clipboardSpreadsheet: async () => "<Workbook/>" });
    clipboard.contents = { text: "1", html: "<table><tr><td>1</td></tr></table>" };
    await controller.paste("values");
    expect(engine.lastOps()[0]).toMatchObject({ source: { kind: "html", spreadsheet: "<Workbook/>" } });
  });

  it("sorts and replaces in the workbook where it was asked for", async () => {
    for (const what of ["sort", "replace"]) {
      const { controller, engine, session } = await controllerSetup();
      const sheet = session.activeSheet;
      await controller.apply([{ type: "setCells", sheet, cells: [{ row: 0, col: 0, input: "2" }, { row: 1, col: 0, input: "1" }] }]);
      let free = () => {};
      const wait = new Promise<void>((resolve) => { free = resolve; });
      const [list, search] = [engine.listAt.bind(engine), engine.find.bind(engine)];
      engine.listAt = async (...given) => { await wait; return list(...given); };
      engine.find = async (...given) => { await wait; return search(...given); };
      const docs: number[] = [];
      const apply = engine.apply.bind(engine);
      engine.apply = (doc, ops) => { if (ops.some((op) => op.type !== "setActiveSheet")) docs.push(doc); return apply(doc, ops); };
      const done = what === "sort" ? sortQuick(controller, true) : find.replaceAll(controller, { ...find.DEFAULT_FIND_OPTIONS, text: "2" }, "3");
      await controller.manager.newWorkbook();
      free();
      await done;
      expect(docs, what).toEqual([session.doc]);
    }
  });

  it("consumes a cut on its first paste", async () => {
    const { controller, engine } = await controllerSetup();
    await controller.runCommand("edit.cut");
    await controller.runCommand("edit.paste");
    expect(engine.lastOps()[0]).toMatchObject({ source: { kind: "internal", cut: true } });
    expect(controller.clipboard.clip.get()).toBeNull();
  });

  it("Ctrl+V waits for the DOM paste event and falls back to the Clipboard API", async () => {
    const { controller, engine, clipboard } = await controllerSetup();
    clipboard.contents = { text: "fallback", html: null };
    const event = key("v", { ctrl: true });
    expect(controller.handleKey(event, "grid")).toBe(true);
    expect(event.prevented).toBe(false);
    await flush();
    expect(engine.lastOps()[0]).toMatchObject({ type: "paste", source: { kind: "text", text: "fallback" } });
  });

  it("paints formats onto the next selection", async () => {
    const { controller, engine, session } = await controllerSetup();
    const grid = fakeGrid();
    controller.attachGrid(session, grid);
    await controller.runCommand("edit.formatPainter");
    expect(grid.cursor).toBe("formatPainter");
    session.selection.set(rangeSelection(session.activeSheet, { r0: 2, c0: 2, r1: 4, c1: 2 }));
    await controller.finishFormatPainter();
    expect(engine.lastOps()).toEqual([
      { type: "copyFormat", sheet: session.activeSheet, source: { r0: 0, c0: 0, r1: 0, c1: 0 }, targets: [{ r0: 2, c0: 2, r1: 4, c1: 2 }] },
    ]);
    expect(grid.cursor).toBe("default");
  });
});

describe("find and go to", () => {
  const sheets = [
    { id: 1, name: "A", hidden: false },
    { id: 2, name: "B", hidden: false },
  ];

  it("picks the next match in Excel order and wraps", () => {
    const matches = [
      { sheet: 2, row: 0, col: 0, display: "" },
      { sheet: 1, row: 5, col: 0, display: "" },
      { sheet: 1, row: 1, col: 3, display: "" },
    ];
    expect(pickNext(matches, { sheet: 1, row: 1, col: 3 }, sheets, false)).toMatchObject({ sheet: 1, row: 5 });
    expect(pickNext(matches, { sheet: 2, row: 0, col: 0 }, sheets, false)).toMatchObject({ sheet: 1, row: 1, col: 3 });
    expect(pickNext(matches, { sheet: 1, row: 1, col: 3 }, sheets, false, true)).toMatchObject({ sheet: 2 });
    expect(pickNext([], { sheet: 1, row: 0, col: 0 }, sheets, false)).toBeNull();
  });

  it("finds the next cell and selects it", async () => {
    const { controller, session } = await controllerSetup();
    const sheet = session.activeSheet;
    await controller.apply([{ type: "setCells", sheet, cells: [{ row: 2, col: 1, input: "Total" }, { row: 6, col: 0, input: "total" }] }]);
    const options = { ...find.DEFAULT_FIND_OPTIONS, text: "total" };
    await find.findNext(controller, options);
    expect(session.selection.get().active).toEqual({ row: 2, col: 1 });
    await find.findNext(controller, options);
    expect(session.selection.get().active).toEqual({ row: 6, col: 0 });
    expect(await find.findAll(controller, options)).toHaveLength(2);
    expect(await find.findAll(controller, { ...options, matchCase: true })).toHaveLength(1);
  });

  it("replaces the active match then moves on", async () => {
    const { controller, engine, session } = await controllerSetup();
    const sheet = session.activeSheet;
    await controller.apply([{ type: "setCells", sheet, cells: [{ row: 0, col: 0, input: "uno" }, { row: 3, col: 0, input: "uno" }] }]);
    const options = { ...find.DEFAULT_FIND_OPTIONS, text: "uno" };
    await find.replaceOne(controller, options, "dos");
    expect(engine.batches.at(-1)?.[0]).toMatchObject({ type: "setCells", sheet, cells: [{ row: 0, col: 0, input: "dos" }] });
    expect(session.selection.get().active).toEqual({ row: 3, col: 0 });
    expect(await find.replaceAll(controller, options, "dos")).toBe(1);
  });

  it("finds and replaces what the formula bar shows", async () => {
    const { controller, engine, session } = await controllerSetup();
    const sheet = session.activeSheet;
    await controller.apply([{ type: "setCells", sheet, cells: [
      { row: 0, col: 0, input: "=SUM(B1,1.5)" }, { row: 1, col: 0, input: "1.5" }, { row: 2, col: 0, input: "'0012" }, { row: 3, col: 0, input: "Resumen" },
    ] }]);
    const look = async (text: string, more = {}) => (await find.findAll(controller, { ...find.DEFAULT_FIND_OPTIONS, text, ...more })).map((m) => m.row);
    expect(await look("suma(")).toEqual([0]);
    expect(await look("SUM(")).toEqual([]);
    expect(await look("1,5")).toEqual([0, 1]);
    expect(await look("1,5", { wholeCell: true })).toEqual([1]);
    expect(await look("0012", { wholeCell: true })).toEqual([2]);
    const replace = (text: string, by: string) => find.replaceAll(controller, { ...find.DEFAULT_FIND_OPTIONS, text }, by);
    expect(await replace("1,5", "2,5")).toBe(2);
    expect(engine.batches.at(-1)?.[0]).toMatchObject({ cells: [{ input: "=SUM(B1,2.5)" }, { input: "2.5" }] });
    expect(await replace("suma", "promedio")).toBe(1);
    expect(engine.batches.at(-1)?.[0]).toMatchObject({ cells: [{ input: "=AVERAGE(B1,2.5)" }] });
    expect(await replace("12", "13")).toBe(1);
    expect(engine.batches.at(-1)?.[0]).toMatchObject({ cells: [{ input: "'0013" }] });
    // What would not be understood changes nothing.
    const before = engine.batches.length;
    expect(await replace("promedio", "promediar")).toBe(0);
    expect(engine.batches).toHaveLength(before);
  });

  it("goes to references on other sheets", async () => {
    const { controller, session } = await controllerSetup();
    await controller.runCommand("sheet.new");
    await flush();
    const [first] = session.info.sheets;
    expect(await find.goTo(controller, "Hoja1!C3:D4")).toBeNull();
    expect(session.activeSheet).toBe(first.id);
    expect(session.selection.get().ranges).toEqual([{ r0: 2, c0: 2, r1: 3, c1: 3 }]);
    expect(await find.goTo(controller, "zz!A1")).toContain("no es válida");
  });
});
