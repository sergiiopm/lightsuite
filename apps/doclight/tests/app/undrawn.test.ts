/** What the question before a PDF names, wherever it is in the document. */
import { expect, it } from "vitest";
import { undrawnIn } from "@/app/undrawn";
import type { DocumentParts, NodeJson, Section } from "@/model/document";
import { createParts } from "@/editor/core";

const line = (...content: NodeJson[]): NodeJson & { type: string } => ({ type: "doc", content: [{ type: "paragraph", content }] });
const raw = (label: string, xml = ""): NodeJson => ({ type: "rawInline", attrs: { label, xml } });
const named = (parts: Partial<DocumentParts>, body = line()) => Object.fromEntries(undrawnIn(body, { ...createParts(), ...parts }));
/** A document whose only section has this header and this footer. */
function withStories(header: NodeJson, footer: NodeJson, isShown = true): Partial<DocumentParts> {
  const { sections, finalSectionId } = createParts();
  const section: Section = { ...sections[finalSectionId], ...(isShown && { headers: { default: "h" }, footers: { first: "f" } }) };
  return { sections: { [section.id]: section }, stories: { h: { kind: "header", doc: header }, f: { kind: "footer", doc: footer } } };
}

it("counts what is in headers, footers and notes", () => {
  expect(named({}, line(raw("chart")))).toEqual({ chart: 1 });
  expect(named(withStories(line(raw("chart")), line()))).toEqual({ chart: 1 });
  expect(named(withStories(line(), line(raw("smartArt"))))).toEqual({ smartArt: 1 });
  expect(named({ footnotes: { 1: line(raw("ole")) } })).toEqual({ ole: 1 });
  expect(named({ endnotes: { 1: line(raw("group")) } })).toEqual({ group: 1 });
  const shape: NodeJson = { type: "shape", attrs: { textDoc: line(raw("chart")) } };
  expect(named(withStories(line(shape), line(raw("chart"))), line(raw("chart")))).toEqual({ chart: 3 });
});

it("does not count a header that no page has", () => {
  expect(named(withStories(line(raw("chart")), line(raw("chart")), false))).toEqual({});
});
