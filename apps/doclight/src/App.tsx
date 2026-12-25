import { useEffect, useState } from "react";
import { useLanguage } from "@/app/i18n";
import { prefs, setPrefs } from "@/app/prefs";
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
  // Without room the outline is over the page, so it goes away as soon as one is back in the text.
  const floating = !wide && outline === true;
  useEffect(() => { if (!wide && prefs.get().outline) setPrefs({ outline: null }); }, [wide]);
  useEffect(() => {
    if (!floating) return;
    const leave = (event: PointerEvent | KeyboardEvent) => {
      const typed = event instanceof KeyboardEvent && (event.ctrlKey || event.altKey || event.metaKey || event.key === "F6" || event.key === "Shift");
      if (!typed && (event.target as Element).closest?.(".canvas")) setPrefs({ outline: null });
    };
    addEventListener("pointerdown", leave, true);
    addEventListener("keydown", leave, true);
    return () => {
      removeEventListener("pointerdown", leave, true);
      removeEventListener("keydown", leave, true);
    };
  }, [floating]);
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
