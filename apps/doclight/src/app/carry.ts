/**
 * An open document as it travels to another window: its text with what is not saved, what can be undone and done again,
 * the place where it was being read and the notices it had. Its file, its images and its copy for a recovery are in
 * Rust, and they are the same in every window.
 */
import type { DocumentFile, DocxContent, OpenedFile } from "@/app/backend";
import { notices, notify, type Notice } from "@/app/messages";
import { addDocument, updateView, type DocumentView, type OpenDocument } from "@/app/session";
import { tellAccess, tellOutside } from "@/app/files";
import { bringState, bringVersion, getParts, keepState, keepVersion, type KeptState, type KeptVersion } from "@/editor/core";
import { getLayout } from "@/layout";
import type { DocumentParts, PreservedFeature } from "@/model/document";

export interface Parcel extends DocxContent {
  file: Omit<DocumentFile, "name" | "recovered"> & Pick<DocumentView, "format" | "title" | "external">;
  text: OpenDocument["text"];
  preserved: PreservedFeature[];
  /** What the file has. Its parts only when they are not those of the document. */
  saved: { doc: KeptVersion; parts?: DocumentParts } | null;
  touched: boolean;
  state: KeptState;
  /** At the top of the window. */
  place: number;
  /** The mouse is carrying it in its new window. */
  held?: boolean;
  /** The mouse let go of it over the bar, where its tab is waiting. */
  joins?: boolean;
  notices: Pick<Notice, "tag" | "tone" | "text">[];
}

/** Those that go away by themselves stay. */
const LASTING = ["access", "preserved", "external", "recovered", "paste", "pasteComments", "save", "fonts"];

/** Where it is being read. A document that is out of sight no longer knows. */
export const placeOf = (target: OpenDocument): number => getLayout(target.editor.view)?.place ?? 0;

export function pack(target: OpenDocument, place: number): Parcel {
  const { id, key, text, preserved, saved, touched, view: { path, access, format, title, external } } = target;
  const { state } = target.editor;
  const parts = getParts(state);
  return {
    file: { id, path, access, format, title, external },
    text, preserved, touched, parts, place,
    body: state.doc.toJSON() as DocxContent["body"],
    saved: saved && { doc: keepVersion(saved.doc, state.doc), parts: saved.parts === parts ? undefined : saved.parts },
    state: keepState(state),
    notices: notices.get().filter(({ document, tag = "" }) => document === key && LASTING.includes(tag)).map(({ tag, tone, text: said }) => ({ tag, tone, text: said })),
  };
}

/** Puts it in this window, as it was in the other one. */
export function unpack({ file, text, preserved, body, parts, saved, touched, state, place, notices: said }: Parcel, where: { replace?: string; index?: number } = {}): OpenDocument {
  const { title, external, format, ...rest } = file;
  const shared = { ...rest, name: "", recovered: false };
  const opened = (format === "docx" ? { ...shared, format, body, parts, preserved } : { ...shared, format, text: "", ...text }) as OpenedFile;
  const target = addDocument(opened, {
    title, ...where,
    arrival: {
      body, parts, touched,
      settle({ view }) {
        view.dispatch(bringState(view.state, state));
        return saved && { doc: bringVersion(saved.doc, view.state.doc), parts: saved.parts ?? getParts(view.state) };
      },
    },
  });
  updateView(target, { external });
  for (const { tag, tone, text: notice } of said) {
    if (tag === "access") tellAccess(target);
    else if (tag === "external" && external) tellOutside(target, external);
    else notify({ document: target.key, tag, tone, lasting: true, text: notice });
  }
  getLayout(target.editor.view)?.scrollToPlace(place);
  return target;
}
