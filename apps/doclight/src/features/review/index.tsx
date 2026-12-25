import type { Editor } from "@tiptap/core";
import { Suspense, lazy, useLayoutEffect } from "react";
import { holdKeys } from "@/app/hold";
import { marginStore, useMargin } from "./store";

const Notes = lazy(() => import("./MarginNotes"));

/** A comment started before the margin is here gets what is typed meanwhile. The text would lose its selection to it. */
function Loading({ editor }: { editor: Editor }) {
  const writing = useMargin(editor).draft !== null;
  useLayoutEffect(() => {
    if (!writing) return;
    const release = holdKeys();
    return () => release(marginStore(editor).state.draft !== null);
  }, [editor, writing]);
  return null;
}

/** Comments and changes beside the text of an editor. `hidden` when another document is on screen. Goes under the page, in a column. */
export const MarginNotes = ({ editor, hidden }: { editor: Editor; hidden?: boolean }) => (
  <Suspense fallback={<Loading editor={editor} />}><Notes editor={editor} hidden={hidden} /></Suspense>
);
