import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { CellEditor, FormulaBar, useEditSession, useEditState } from "@/editor";
import { describeCsvOptions } from "@/files/csv";
import { joinList, summarizeFidelity } from "@/files/fidelity";
import { SpreadsheetGrid, type GridHandle } from "@/grid";
import { openFilterMenu } from "@/hooks/actions/data-actions";
import { fitTyped } from "@/hooks/actions/fit-typed";
import { useStore } from "@/hooks/store";
import { useLocale } from "@/hooks/use-locale";
import { useSettings } from "@/hooks/use-settings";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { PictureLayer } from "@/pictures/PictureLayer";
import { Button, IconButton } from "@/ui";
import { CellRuleView } from "./CellRule";
import { useController } from "./context";

// It loads when first used, which keeps the start short.
const FormatPanel = lazy(() => import("@/formats/FormatPanel").then((m) => ({ default: m.FormatPanel })));

/**
 * One open workbook: formula bar, warnings and grid with its editor and charts. Mounted
 * for the active tab, so each document has its own; the scroll and the zoom of each
 * sheet live in the session.
 */
export function WorkbookView({ session }: { session: WorkbookSession }) {
  const controller = useController();
  const { doc, activeSheet: sheet } = useStore(session.meta).info;
  const { defaultFont } = useSettings();
  const ChartLayer = useStore(controller.charts.layer);
  const formats = useStore(controller.formatPanel);

  // In state, so that the editor draws again when the grid is there.
  const [grid, setGrid] = useState<GridHandle | null>(null);
  const gridRef = useRef(grid);
  gridRef.current = grid;

  const editor = useEditSession({
    engine: session.engine,
    doc,
    selection: session.selection,
    locale: useLocale(),
    getGrid: () => gridRef.current,
    getSheets: () => session.info.sheets,
    onNavigateSheet: (target, range) => void controller.select(target, range).then(() => controller.focusGrid(true)),
    onCommit: (ops) => {
      const entered = controller.manager.applyEdit(session, ops);
      // Whoever typed does not wait for the width.
      void entered.then(async () => fitTyped(controller.manager, session, await ops)).catch(() => undefined);
      return entered;
    },
    checkRule: (target, cell) => {
      const known = controller.cellRule.get();
      if (known && !known.rule && known.sheet === target && known.cell.row === cell.row && known.cell.col === cell.col) return null;
      // It may depend on what was typed just before.
      const before = session.typing;
      return async (input) => {
        await before;
        return session.engine.checkRule(doc, target, cell, input);
      };
    },
    onShortened: (typed) => controller.notify(t("msg.shortened", { typed }), "info"),
  });
  const { status, mode } = useEditState(editor);

  useEffect(() => {
    session.editor = editor;
    return () => { if (session.editor === editor) session.editor = null; };
  }, [session, editor]);
  useEffect(() => session.editMode.set(status === "idle" ? "ready" : mode), [session, status, mode]);
  useEffect(() => {
    controller.attachGrid(session, grid);
    return () => { if (session.grid === grid) controller.attachGrid(session, null); };
  }, [controller, session, grid]);

  return (
    <>
      <main className="workbook">
        <FormulaBar session={editor} />
        <Banner session={session} />
        <div data-grid-host className="grid-host">
          <SpreadsheetGrid
            ref={setGrid}
            style={{ position: "absolute", inset: 0 }}
            engine={session.engine}
            doc={doc}
            sheet={sheet}
            selection={session.selection}
            initialView={session.viewFor(sheet)}
            onApply={(ops) => void controller.manager.apply(session, ops)}
            onEditRequest={editor.start}
            onUnhandledKey={(event) => { controller.handleKey(event, "grid"); }}
            onContextMenu={(event) => controller.openContextMenu(event)}
            onFilterButton={(row, col, { left: x, top: y, width, height }) => {
              // It comes on pressing. Open before the release, the browser would take that release for a click outside.
              window.addEventListener("pointerup", () => setTimeout(() => openFilterMenu(controller, row, col, { x, y, width, height })), { once: true });
            }}
            onViewportChange={(view) => session.setViewport(view)}
          />
          <CellEditor session={editor} grid={grid} defaultFontFamily={defaultFont.family} defaultFontSizePt={defaultFont.size} />
          <CellRuleView grid={grid} editing={status === "editing"} />
          <PictureLayer engine={session.engine} doc={doc} sheet={sheet} grid={grid} />
          {ChartLayer && <ChartLayer engine={session.engine} doc={doc} sheet={sheet} grid={grid} apply={(ops) => controller.manager.apply(session, ops)} />}
        </div>
      </main>
      {formats && <Suspense fallback={null}><FormatPanel session={session} /></Suspense>}
    </>
  );
}

/** What saving would lose, or how a CSV was read. */
function Banner({ session }: { session: WorkbookSession }) {
  useLanguage();
  const controller = useController();
  const { info, warningsDismissed, csvHintDismissed } = useStore(session.meta);
  const { message, limits, preserved, editable } = summarizeFidelity(info.warnings);
  const kept = [...preserved, ...editable];
  const close = (patch: Parameters<WorkbookSession["patchMeta"]>[0]) => (
    <IconButton icon="x" label={t("shell.dismiss")} onClick={() => {
      session.patchMeta(patch);
      controller.focusGrid();
    }} />
  );
  if (message && !warningsDismissed) {
    return (
      <div role="alert" className="banner" data-tone="warning">
        <p>{message}{kept.length > 0 && <span> {t("shell.willKeep", { list: joinList(kept) })}</span>}</p>
        {close({ warningsDismissed: true })}
      </div>
    );
  }
  if (limits && !warningsDismissed) return <div role="status" className="banner"><p>{limits}</p>{close({ warningsDismissed: true })}</div>;
  if (!info.csv || info.sourceFormat !== "csv" || csvHintDismissed || session.source.kind === "new") return null;
  return (
    <div className="banner">
      <p>{t("shell.csvOpened", { options: describeCsvOptions(info.csv) })}</p>
      <Button onClick={() => controller.openDialog({ kind: "csvOptions", sessionId: session.id })}>{t("shell.change")}</Button>
      {close({ csvHintDismissed: true })}
    </div>
  );
}
