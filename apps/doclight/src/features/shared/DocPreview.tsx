import { EditorState } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, type CSSProperties } from "react";
import { BASE_CSS, createStatePlugins, doclightSchema, documentCss } from "@/editor/core";
import type { DocumentParts, NodeJson } from "@/model/document";
import "./controls.css";

/** Several previews of the same document share their rules. */
const sheets = new WeakMap<DocumentParts, CSSStyleSheet>();
function sheetOf(parts: DocumentParts): CSSStyleSheet {
  let sheet = sheets.get(parts);
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(`${BASE_CSS}${documentCss(parts)}.dl-doc{outline:none;pointer-events:none;transform-origin:0 0;--dl-auto-color:var(--ink)}`);
    sheets.set(parts, sheet);
  }
  return sheet;
}

/**
 * A piece of document drawn with the styles of `parts`. It lives in a shadow tree, so neither
 * the styles of the open document nor those of the dialog around it change how it looks.
 */
export function DocPreview({ doc, parts, zoom = 1, padding = 0, className = "", style, label }: {
  doc: NodeJson; parts: DocumentParts; zoom?: number; padding?: number | string; className?: string; style?: CSSProperties; label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current!;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [sheetOf(parts)];
    const mount = document.createElement("div");
    root.append(mount);
    const view = new EditorView(mount, {
      state: EditorState.create({ doc: doclightSchema().nodeFromJSON(doc), plugins: createStatePlugins(parts) }),
      editable: () => false,
      attributes: { class: "dl-doc", tabindex: "-1", style: `transform:scale(${zoom});width:${100 / zoom}%;box-sizing:border-box;padding:${typeof padding === "number" ? `${padding}px` : padding}` },
    });
    return () => {
      view.destroy();
      mount.remove();
    };
  }, [doc, parts, zoom, padding]);
  return <div ref={ref} className={`fx-preview ${className}`} style={style} aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label} />;
}
