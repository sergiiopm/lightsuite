import { EditorState } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import { useEffect, useRef, type CSSProperties } from "react";
import { createStatePlugins, doclightSchema, documentCss } from "@/editor/core";
import type { DocumentParts, NodeJson } from "@/model/document";
import "./controls.css";

let next = 0;

/** A piece of document drawn with the styles of `parts`, apart from the ones of the open document. */
export function DocPreview({ doc, parts, zoom = 1, className = "", style, label }: {
  doc: NodeJson; parts: DocumentParts; zoom?: number; className?: string; style?: CSSProperties; label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current!;
    const scope = `fx-pv-${(next += 1)}`;
    const css = document.createElement("style");
    css.textContent = documentCss(parts).replaceAll(".dl-doc", `.${scope}`).replaceAll(".dl-textbox", `.${scope} .dl-textbox`);
    const mount = document.createElement("div");
    host.append(css, mount);
    const view = new EditorView(mount, {
      state: EditorState.create({ doc: doclightSchema().nodeFromJSON(doc), plugins: createStatePlugins(parts) }),
      editable: () => false,
      attributes: { class: `dl-doc ${scope}`, tabindex: "-1", ...(zoom !== 1 && { style: `transform:scale(${zoom});width:${100 / zoom}%` }) },
    });
    return () => {
      view.destroy();
      host.replaceChildren();
    };
  }, [doc, parts, zoom]);
  return <div ref={ref} className={`fx-preview ${className}`} style={style} aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label} />;
}
