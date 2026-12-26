import { lazy, Suspense, useCallback } from "react";
import { useStore } from "@/hooks/store";
import { printing } from "@/print/state";
import { useController } from "../context";

// They load when first used, which keeps the start short.
const simple = () => import("./SimpleDialogs");
const data = () => import("./DataDialogs");
const FormatCellsDialog = lazy(() => import("./FormatCellsDialog").then((m) => ({ default: m.FormatCellsDialog })));
const FindPanel = lazy(() => import("./FindPanel").then((m) => ({ default: m.FindPanel })));
const SortDialog = lazy(() => data().then((m) => ({ default: m.SortDialog })));
const CsvOptionsDialog = lazy(() => data().then((m) => ({ default: m.CsvOptionsDialog })));
const OptionsDialog = lazy(() => data().then((m) => ({ default: m.OptionsDialog })));
const AboutDialog = lazy(() => simple().then((m) => ({ default: m.AboutDialog })));
const DeleteSheetDialog = lazy(() => simple().then((m) => ({ default: m.DeleteSheetDialog })));
const GoToDialog = lazy(() => simple().then((m) => ({ default: m.GoToDialog })));
const PasteSpecialDialog = lazy(() => simple().then((m) => ({ default: m.PasteSpecialDialog })));
const ShiftCellsDialog = lazy(() => simple().then((m) => ({ default: m.ShiftCellsDialog })));
const SizeDialog = lazy(() => simple().then((m) => ({ default: m.SizeDialog })));
const UnhideSheetsDialog = lazy(() => simple().then((m) => ({ default: m.UnhideSheetsDialog })));
const QuestionDialog = lazy(() => simple().then((m) => ({ default: m.QuestionDialog })));
const PrintDialog = lazy(() => import("@/print/PrintDialog").then((m) => ({ default: m.PrintDialog })));
const UnsavedDialog = lazy(() => simple().then((m) => ({ default: m.UnsavedDialog })));

export function DialogHost() {
  const controller = useController();
  const dialog = useStore(controller.dialog);
  const pending = useStore(controller.manager.pending);
  const question = useStore(controller.manager.question);
  const isPrinting = useStore(printing);
  const onClose = useCallback(() => controller.closeDialog(), [controller]);
  const content = () => {
    switch (dialog?.kind) {
      case "formatCells": return <FormatCellsDialog tab={dialog.tab} onClose={onClose} />;
      case "find": return <FindPanel tab={dialog.tab} onClose={onClose} />;
      case "goTo": return <GoToDialog onClose={onClose} />;
      case "sortCustom": return <SortDialog onClose={onClose} />;
      case "insertCells": return <ShiftCellsDialog insert onClose={onClose} />;
      case "deleteCells": return <ShiftCellsDialog insert={false} onClose={onClose} />;
      case "pasteSpecial": return <PasteSpecialDialog onClose={onClose} />;
      case "csvOptions": return <CsvOptionsDialog sessionId={dialog.sessionId} onClose={onClose} />;
      case "rowHeight": return <SizeDialog axis="row" onClose={onClose} />;
      case "colWidth": return <SizeDialog axis="col" onClose={onClose} />;
      case "deleteSheet": return <DeleteSheetDialog sheet={dialog.sheet} onClose={onClose} />;
      case "unhideSheets": return <UnhideSheetsDialog onClose={onClose} />;
      case "about": return <AboutDialog onClose={onClose} />;
      case "options": return <OptionsDialog onClose={onClose} />;
      default: return null;
    }
  };
  return <Suspense fallback={null}>{content()}{isPrinting && <PrintDialog onClose={() => printing.set(false)} />}{pending && <UnsavedDialog />}{question && <QuestionDialog />}</Suspense>;
}
