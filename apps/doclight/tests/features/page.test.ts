import { describe, expect, it } from "vitest";
import { createParts } from "@/editor/core";
import { MARGINS, marginsOf, mergeSection, paperOf, turn } from "@/features/page/setup";

const section = createParts().sections.final;
describe("page setup", () => {
  it("knows papers in both orientations and turns the margins with the sheet", () => {
    expect(paperOf(section.page)).toBe("A4");
    const turned = turn(section.page, { ...section.margins, top: 1, right: 2, bottom: 3, left: 4 });
    expect(turned.page).toEqual({ width: 16838, height: 11906, orientation: "landscape" });
    expect(paperOf(turned.page)).toBe("A4");
    const back = turn(turned.page, turned.margins);
    expect(back.page).toEqual(section.page);
    expect(back.margins).toMatchObject({ top: 1, right: 2, bottom: 3, left: 4 });
  });
  it("changes only what was touched", () => {
    const next = mergeSection(section, { margins: MARGINS.narrow, pageNumbers: null, columns: { count: 2 } });
    expect(marginsOf(next.margins)).toBe("narrow");
    expect(next).toMatchObject({ page: section.page, columns: { count: 2, space: 708 }, margins: { header: 708 }, dirty: true });
  });
});
