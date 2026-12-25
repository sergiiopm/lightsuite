import { describe, expect, it } from "vitest";
import { createStatePlugins, doclightSchema, findToc, getOutline } from "@/editor/core";
import { TEMPLATE_IDS, buildTemplate } from "@/features/templates/templates";
import { paperOf } from "@/features/templates/paper";
import type { NodeJson } from "@/model/document";
import { EditorState } from "@tiptap/pm/state";

const walk = (node: NodeJson): NodeJson[] => [node, ...(node.content ?? []).flatMap(walk)];

describe.each(TEMPLATE_IDS.flatMap((id) => (["es", "en"] as const).map((language) => ({ id, language }))))("$id in $language", ({ id, language }) => {
  const { body, parts } = buildTemplate(id, language, { today: new Date(2026, 0, 5) });
  const nodes = [body, ...Object.values(parts.stories).map((story) => story.doc)].flatMap(walk);
  it("is a valid document with styles that exist and no direct text format", () => {
    const doc = doclightSchema().nodeFromJSON(body);
    doc.check();
    for (const node of nodes) {
      if (node.attrs?.styleId) expect(Object.keys(parts.styles.styles)).toContain(node.attrs.styleId);
      expect(node.attrs?.markRun ?? null).toBeNull();
      for (const mark of node.marks ?? []) expect(["bold", "link"]).toContain(mark.type);
    }
    for (const style of Object.values(parts.styles.styles)) {
      if (style.basedOn) expect(Object.keys(parts.styles.styles)).toContain(style.basedOn);
      if (style.paragraph?.numbering) expect(Object.keys(parts.numbering.lists)).toContain(style.paragraph.numbering.numId);
    }
    const state = EditorState.create({ doc, plugins: createStatePlugins(parts) });
    if (id === "report") expect(findToc(doc)!.node.childCount).toBe(1 + getOutline(state).length);
  });
  it("writes the date and the text in its language", () => {
    const all = nodes.map((node) => node.text ?? "").join(" ");
    if (id !== "blank") expect(all).toContain(language === "es" ? "5 de enero de 2026" : "5 January 2026");
    expect(all).not.toMatch(/[«»]/);
    expect(parts.settings.language).toBe(language === "es" ? "es-ES" : "en-GB");
  });
});

it("chooses the paper of the region", () => {
  expect(["Europe/Madrid", "Atlantic/Canary", "America/Argentina/Cordoba", "America/Sao_Paulo", "Europe/London", ""].map(paperOf)).toEqual(Array(6).fill("a4"));
  expect(["America/New_York", "America/Mexico_City", "America/Bogota", "America/Toronto", "Pacific/Honolulu", "Asia/Manila"].map(paperOf)).toEqual(Array(6).fill("letter"));
});
