import { describe, expect, it } from "vitest";
import { t } from "@/app/i18n";
import { pagesOf, tellWord } from "../../src/word/commands";

describe("what did not go to Word", () => {
  it("names its pages, together those that are together", () => {
    const list = (of: string, count = 2) => t("word.at", { count, list: of });
    expect(pagesOf([3])).toBe(list("3", 1));
    expect(pagesOf([4, 1, 2, 3])).toBe(list("1-4"));
    expect(pagesOf([1, 5, 9])).toMatch(/1, 5,? (y|and) 9/);
  });
  it("does not make a list without end", () => {
    const text = pagesOf([1, 3, 5, 7, 9, 11, 13]);
    expect(text).toContain(t("word.more", { count: 3 }));
    expect(text).not.toContain("9");
  });
  it("is a line for each thing", () => {
    expect(tellWord([{ what: "scan", pages: [2] }, { what: "notes", pages: [1] }])).toHaveLength(2);
  });
});
