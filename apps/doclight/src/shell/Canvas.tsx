import { useEffect, useLayoutEffect, useRef } from "react";
import { activeDocument, documents, getDocument, setMount } from "@/app/session";
import { useStore } from "@/app/store";
import { MarginNotes } from "@/features";
import { Notices } from "./Notices";
import { PanelOf } from "./Panels";

/**
 * What opens under the page takes its room from it and never covers it. The line of the cursor stays in sight
 * when it was there before.
 */
function keepLineInSight(frame: HTMLElement): ResizeObserver {
  let before = frame.clientHeight;
  const observer = new ResizeObserver(() => {
    const height = frame.clientHeight;
    const lost = before - height;
    before = height;
    const target = activeDocument();
    if (lost <= 0 || !target) return;
    const { bottom } = frame.getBoundingClientRect();
    const { view, state } = target.story?.editor ?? target.editor;
    try {
      const line = view.coordsAtPos(state.selection.head);
      if (line.bottom > bottom - 8 && line.top < bottom + lost) target.element.scrollTop += line.bottom - bottom + 24;
    } catch {
      // The text has just changed, and the page brings the cursor into sight by itself.
    }
  });
  observer.observe(frame);
  return observer;
}

/** The page. Documents put their own element here, so React never touches the text. */
export function Canvas() {
  const mount = useRef<HTMLDivElement>(null);
  const active = useStore(documents, (value) => value.active);
  const keys = useStore(documents, ({ list }) => list.map((view) => view.key).join());
  useLayoutEffect(() => {
    setMount(mount.current);
    return () => setMount(null);
  }, []);
  useEffect(() => {
    const element = mount.current!;
    const seen = keepLineInSight(element);
    return () => seen.disconnect();
  }, []);
  return (
    <main className="canvas">
      <div className="canvas-documents" ref={mount} />
      {keys && keys.split(",").map((key) => {
        const target = getDocument(key);
        return target && <MarginNotes key={key} editor={target.editor} hidden={key !== active} />;
      })}
      <PanelOf kind="inline" />
      <Notices />
    </main>
  );
}
