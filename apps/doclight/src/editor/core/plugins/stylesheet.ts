/** Keeps the generated stylesheet of an editor in the page, scoped by document. */
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { DocumentParts } from "@/model/document";
import { getParts } from "../parts";
import { BASE_CSS, documentCss } from "../styles/css";
import { clearFontMetrics } from "../styles/fonts";

let baseStyle: HTMLStyleElement | null = null;
let nextScope = 1;

function ensureBase(document: Document) {
  if (baseStyle?.isConnected) return;
  baseStyle = document.createElement("style");
  baseStyle.dataset.doclight = "base";
  baseStyle.textContent = BASE_CSS;
  // First in the page, so an application stylesheet can override it.
  document.head.prepend(baseStyle);
}

const inputs = (parts: DocumentParts) => [parts.styles, parts.numbering, parts.settings.defaultTabStop, parts.comments];

export function stylesheetPlugin(): Plugin {
  const scope = `dl-scope-${nextScope++}`;
  return new Plugin({
    props: { attributes: { class: `dl-doc ${scope}` } },
    view(view: EditorView) {
      const { ownerDocument } = view.dom;
      ensureBase(ownerDocument);
      const style = ownerDocument.createElement("style");
      style.dataset.doclight = scope;
      ownerDocument.head.append(style);
      let used: unknown[] = [];
      const render = () => {
        const parts = getParts(view.state);
        const next = inputs(parts);
        if (next.every((value, index) => value === used[index])) return;
        used = next;
        // Several documents can be open in the page, each with its own Heading 1.
        const css = documentCss(parts).replaceAll(".dl-doc", `.${scope}`).replaceAll(".dl-textbox", `.${scope} .dl-textbox`);
        if (css !== style.textContent) style.textContent = css;
      };
      render();
      const refresh = () => {
        clearFontMetrics();
        used = [];
        render();
      };
      ownerDocument.fonts?.addEventListener?.("loadingdone", refresh);
      return {
        update: render,
        destroy() {
          ownerDocument.fonts?.removeEventListener?.("loadingdone", refresh);
          style.remove();
        },
      };
    },
  });
}
