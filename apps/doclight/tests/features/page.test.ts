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
  it("keeps columns of different width until their number or their space changes", () => {
    const widths = [{ width: 2000, space: 400 }, { width: 6000, space: 0 }];
    const uneven = { ...section, columns: { count: 2, space: 400, separator: false, widths } };
    expect(mergeSection(uneven, { margins: MARGINS.narrow }).columns).toEqual(uneven.columns);
    expect(mergeSection(uneven, { columns: { separator: true, count: 2 } }).columns).toEqual({ ...uneven.columns, separator: true });
    expect(mergeSection(uneven, { columns: { count: 3 } }).columns).toEqual({ count: 3, space: 400, separator: false });
    expect(mergeSection(uneven, { columns: { space: 700 } }).columns).toEqual({ count: 2, space: 700, separator: false });
    expect(uneven.columns.widths).toBe(widths);
  });
});
