import type { NodeJson } from "@/model/document";
import { runPropsToMarkJson } from "@/editor/core/props";
import type { RunProps } from "@/model/document";

export const t = (text: string, run: RunProps = {}, extra: NodeJson["marks"] = []): NodeJson => {
  const marks = [...runPropsToMarkJson(run), ...extra];
  return marks.length ? { type: "text", text, marks } : { type: "text", text };
};
export const p = (content: string | NodeJson[] = [], attrs: Record<string, unknown> = {}): NodeJson => ({
  type: "paragraph",
  attrs,
  content: typeof content === "string" ? (content ? [t(content)] : []) : content,
});
export const li = (text: string, numId: string, level = 0, attrs: Record<string, unknown> = {}) =>
  p(text, { numbering: { numId, level }, ...attrs });
export const doc = (...content: NodeJson[]): NodeJson => ({ type: "doc", content });
export const table = (rows: (string | NodeJson)[][], attrs: Record<string, unknown> = {}): NodeJson => ({
  type: "table",
  attrs,
  content: rows.map((cells) => ({
    type: "tableRow",
    content: cells.map((cell) =>
      typeof cell === "string" ? { type: "tableCell", content: [p(cell)] } : cell),
  })),
});
