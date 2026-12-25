import { useEffect } from "react";
import { t } from "@/app/i18n";
import type { AppController } from "@/hooks/app-controller";
import { useStore } from "@/hooks/store";
import { useLocale } from "@/hooks/use-locale";
import { useAppController } from "@/hooks/use-app-controller";
import { areaKey } from "@/shell/areas";
import { BottomBar } from "@/shell/BottomBar";
import { ContextBar } from "@/shell/ContextBar";
import { ControllerProvider } from "@/shell/context";
import { DialogHost } from "@/shell/dialogs/DialogHost";
import { Empty } from "@/shell/Empty";
import { FilterMenu } from "@/shell/FilterMenu";
import { GridMenu } from "@/shell/GridMenu";
import { Notices } from "@/shell/Notices";
import { Palette } from "@/shell/Palette";
import { TitleBar } from "@/shell/TitleBar";
import { WorkbookView } from "@/shell/WorkbookView";

export default function App() {
  const controller = useAppController();
  if (!controller) return <p className="starting">{t("shell.loading")}</p>;
  return <ControllerProvider controller={controller}><Shell controller={controller} /></ControllerProvider>;
}

/** Title with the workbooks, tools of what is selected, workbook, and one bar at the bottom. */
function Shell({ controller }: { controller: AppController }) {
  const { sessions, activeId } = useStore(controller.manager.state);
  // The numbers of the bars and the dialogs follow it.
  useLocale();
  const active = sessions.find(({ id }) => id === activeId) ?? null;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (areaKey(controller, event)) event.preventDefault(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller]);
  return (
    <>
      <TitleBar />
      <ContextBar />
      <div className="work">
        {active ? <WorkbookView key={`${active.id}:${active.doc}`} session={active} /> : <Empty />}
        <Notices />
      </div>
      <BottomBar session={active} />
      <GridMenu />
      <FilterMenu />
      <DialogHost />
      <Palette />
    </>
  );
}
