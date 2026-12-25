import { useLayoutEffect, useRef } from "react";
import { documents, getDocument, setMount } from "@/app/session";
import { useStore } from "@/app/store";
import { MarginNotes } from "@/features";
import { Notices } from "./Notices";
import { PanelOf } from "./Panels";

/** The page. Documents put their own element here, so React never touches the text. */
export function Canvas() {
  const mount = useRef<HTMLDivElement>(null);
  const keys = useStore(documents, ({ list }) => list.map((view) => view.key).join());
  useLayoutEffect(() => {
    setMount(mount.current);
    return () => setMount(null);
  }, []);
  return (
    <main className="canvas">
      <div className="canvas-documents" ref={mount} />
      {keys && keys.split(",").map((key) => {
        const target = getDocument(key);
        return target && <MarginNotes key={key} editor={target.editor} />;
      })}
      <PanelOf kind="inline" />
      <Notices />
    </main>
  );
}
