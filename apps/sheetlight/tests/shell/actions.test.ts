import { describe, expect, it } from "vitest";
import { installCharts } from "@/charts/shell-integration";
import { commandsFor, entriesOf, missingFor } from "@/shell/Palette";
import { controllerSetup } from "./helpers";

/** The commands of the version before this interface. A redesign moves them, and loses none. */
const BEFORE = `
app.about app.options data.clearFilters data.filter data.sortAsc data.sortCustom data.sortDesc delete.cells delete.cols delete.rows
delete.smart edit.cancel edit.clearAll edit.clearContents edit.clearFormats edit.copy edit.cut edit.find edit.formatPainter edit.goTo
edit.paste edit.pasteSpecial edit.pasteValues edit.redo edit.replace edit.undo file.close file.csvOptions file.new file.open file.save
file.saveAs format.alignBottom format.alignCenter format.alignLeft format.alignMiddle format.alignRight format.alignTop format.autofitCols
format.bold format.borders format.cells format.cells.font format.colWidth format.decimals.decrease format.decimals.increase format.fill
format.fontColor format.fontGrow format.fontShrink format.hideCols format.hideRows format.indentDecrease format.indentIncrease
format.italic format.merge format.mergeAcross format.mergeCenter format.noFill format.numFmt.percentInteger format.numFmt.thousands
format.rowHeight format.strike format.underline format.underlineDouble format.unhideCols format.unhideRows format.unmerge format.wrap
insert.cells insert.chart insert.cols insert.rows insert.smart sheet.delete sheet.duplicate sheet.hide sheet.new sheet.next
sheet.previous sheet.rename sheet.unhide view.freezeFirstCol view.freezePanes view.freezeTopRow view.gridLines view.toggleTheme
view.unfreeze view.zoomIn view.zoomOut workbook.next workbook.previous
format.borders.all format.borders.bottom format.borders.doubleBottom format.borders.inner format.borders.innerHorizontal format.borders.innerVertical format.borders.left format.borders.none format.borders.outer format.borders.right format.borders.thickOuter format.borders.top
`.trim().split(/\s+/);

describe("actions of the interface", () => {
  it("keeps every command", async () => {
    const { controller } = await controllerSetup();
    installCharts(controller);
    const ids = new Set<string>(controller.registry.all().map(({ id }) => id));
    expect(BEFORE.filter((id) => !ids.has(id))).toEqual([]);
  });

  it("offers in the palette everything that can be done, with a name of its own", async () => {
    const { controller } = await controllerSetup();
    installCharts(controller);
    const { actions } = entriesOf(controller);
    const offered = new Set(actions.map(({ key }) => key));
    const missing = controller.registry.all().filter(({ id, isEnabled }) => (isEnabled?.() ?? true) && !offered.has(id)).map(({ id }) => id);
    expect(missing).toEqual(["view.palette"]);
    const names = actions.map(({ text }) => text);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it("puts first the one whose name is written whole", async () => {
    const { controller } = await controllerSetup();
    installCharts(controller);
    const { actions } = entriesOf(controller);
    expect(actions.filter(({ text }) => commandsFor(actions, text)[0]?.text !== text).map(({ text }) => [text, commandsFor(actions, text)[0]?.text])).toEqual([]);
  });

  it("says what it does not have when somebody looks for it, and only then", () => {
    expect(["tabla dinámica", "macro", "validación", "insertar nota", "cuadro de texto", "crear tabla", "vínculos externos", "referencia 3D"].map((words) => missingFor(words)[0]))
      .toEqual(["pivots", "macros", "validation", "notes", "shapes", "tables", "otherBooks", "severalSheets"]);
    expect(["", "ne", "negrita", "ordenar", "guardar", "filtro", "gráfico"].flatMap((words) => missingFor(words))).toEqual([]);
  });
});
