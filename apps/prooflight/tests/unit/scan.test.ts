import { describe, expect, it } from "vitest";
import { t } from "@/app/i18n";
import type { Paper } from "../../src/app/paper";
import { tellRecognised } from "../../src/scan/commands";

// Sheets 10, 11 and so on are pages 1, 2 and so on.
const paper = { indexOf: (id: number) => id - 10, may: { copy: true } } as Paper;
const closed = { ...paper, may: { copy: false } } as Paper;
const nothing = { scans: 0, left: 0, done: [], empty: [], failed: [], missing: null };

describe("what recognising says at the end", () => {
  it("that there was nothing to do", () => expect(tellRecognised(paper, nothing)).toBe(t("scan.nothing")));
  it("how many pages, and which ones have nothing or could not be read", () => {
    const said = tellRecognised(paper, { ...nothing, scans: 6, done: [10, 13, 14], empty: [11, 12], failed: [15] });
    expect(said).toBe("The text of 3 pages can now be searched and copied. There is no text on pages 2 and 3. It was not possible to read page 6.");
  });
  it("nothing of copying in a file that does not allow it", () => {
    expect(tellRecognised(closed, { ...nothing, scans: 1, done: [10] })).toBe("The text of one page can now be searched. The file does not allow copying it.");
    expect(tellRecognised(closed, { ...nothing, scans: 3, done: [10, 11, 12] })).toBe("The text of 3 pages can now be searched. The file does not allow copying it.");
  });
  it("what is left when it is stopped", () => expect(tellRecognised(paper, { ...nothing, scans: 9, left: 8, done: [10] })).toBe("The text of one page can now be searched and copied. 8 are still to be recognised."));
  it("the name of the language that is not here, and how to add it", () => {
    expect(tellRecognised(paper, { ...nothing, scans: 1, done: [10], missing: "fr" })).toContain("French, which Windows cannot read on this computer");
  });
});
