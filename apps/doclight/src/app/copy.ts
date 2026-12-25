/** Copying without the colors of the document, for a mail or a page with colors of its own. */
import type { Editor } from "@tiptap/core";
import { Fragment, Slice, type Node as PmNode } from "@tiptap/pm/model";
import { getParts, serializeSlice } from "@/editor/core";
import { SLICE_MIME } from "@/editor/core/clipboard/plugin";

const COLORS = new Set(["color", "highlight", "shading"]);

function plainNode(node: PmNode): PmNode {
  const marks = node.marks.filter((mark) => !COLORS.has(mark.type.name)).map((mark) => (mark.attrs.color ? mark.type.create({ ...mark.attrs, color: null }) : mark));
  if (node.isText) return node.mark(marks);
  const attrs = node.attrs.shading ? { ...node.attrs, shading: null } : node.attrs;
  return node.type.create(attrs, plainFragment(node.content), marks);
}
function plainFragment(content: Fragment): Fragment {
  const nodes: PmNode[] = [];
  content.forEach((node) => void nodes.push(plainNode(node)));
  return Fragment.fromArray(nodes);
}

/** The editor writes the colors of the styles in the HTML too, as with a heading. */
function plainHtml(html: string): string {
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const element of page.querySelectorAll<HTMLElement>("[style]")) {
    element.style.removeProperty("color");
    element.style.removeProperty("background-color");
    if (!element.getAttribute("style")) element.removeAttribute("style");
  }
  return page.body.innerHTML;
}

/** Returns false when there was nothing to copy. */
export function copyWithoutColors(editor: Editor, documentId: string): boolean {
  const { view, state } = editor;
  if (state.selection.empty) return false;
  const { content, openStart, openEnd } = state.selection.content();
  const { html, text, data } = serializeSlice(new Slice(plainFragment(content), openStart, openEnd), getParts(state), { documentId });
  // The browser only gives access to a private format inside the event.
  const onCopy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData!.setData("text/html", plainHtml(html));
    event.clipboardData!.setData("text/plain", text.replace(/\n/g, "\r\n"));
    event.clipboardData!.setData(SLICE_MIME, data);
  };
  view.focus();
  window.addEventListener("copy", onCopy, true);
  try {
    return document.execCommand("copy");
  } finally {
    window.removeEventListener("copy", onCopy, true);
  }
}
