import { useEffect, useState } from "react";
import { useLanguage } from "@/app/i18n";
import { prefs } from "@/app/prefs";
import { useStore } from "@/app/store";
import { Canvas } from "@/shell/Canvas";
import { OUTLINE_ROOM } from "@/shell/commands";
import { ContextBar } from "@/shell/ContextBar";
import { ContextMenu } from "@/shell/ContextMenu";
import { Outline } from "@/shell/Outline";
import { Palette } from "@/shell/Palette";
import { PanelOf } from "@/shell/Panels";
import { QuestionDialog } from "@/shell/Question";
import { StatusBar } from "@/shell/StatusBar";
import { TitleBar } from "@/shell/TitleBar";

export default function App() {
  useLanguage();
  const outline = useStore(prefs, (value) => value.outline);
  const [wide, setWide] = useState(() => innerWidth >= OUTLINE_ROOM);
  useEffect(() => {
    const check = () => setWide(innerWidth >= OUTLINE_ROOM);
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);
  return (
    <>
      <TitleBar />
      <ContextBar />
      <div className="work">
        {(outline ?? wide) && <Outline />}
        <Canvas />
        <PanelOf kind="side" />
      </div>
      <StatusBar />
      <PanelOf kind="dialog" />
      <Palette />
      <ContextMenu />
      <QuestionDialog />
    </>
  );
}
