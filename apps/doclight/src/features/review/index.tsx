import type { Editor } from "@tiptap/core";
import { Suspense, lazy } from "react";

const Notes = lazy(() => import("./MarginNotes"));
/** Comments and changes beside the text of an editor. */
export const MarginNotes = ({ editor }: { editor: Editor }) => <Suspense fallback={null}><Notes editor={editor} /></Suspense>;
