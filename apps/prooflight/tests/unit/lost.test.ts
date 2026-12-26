import { describe, expect, it } from "vitest";
import { t } from "@/app/i18n";
import { tellLost } from "../../src/app/lost";

const said = (...lines: string[]) => tellLost(lines).map(({ text }) => text);

describe("what a file loses", () => {
  it("of a damaged one, that it is repaired and that its properties go", () => {
    expect(said("the damaged file as it was: it is written again whole, repaired", "the title, the author and what else the damaged file said of itself"))
      .toEqual([t("lost.repaired"), t("lost.properties")]);
  });
  it("tells the fields of a duplicated page from those of a joined file", () => {
    expect(said("the name of 7 fields in the copy of page 1: they now end in a number")).toEqual([t("lost.copied")]);
    expect(said("file 2: the name of 2 form fields: another file used it, so they now end in a number")).toEqual([t("lost.fields")]);
    expect(said("file 2: 1 boxes without a drawing of all their letters: each viewer draws the fields in its own way")).toEqual([t("lost.looks")]);
  });
  it("says each password sentence once", () => {
    expect(said("password protection: a joined file does not bring its own", "file 2: password protection: the result has that of the first file, if it had one")).toEqual([t("lost.password")]);
  });
});
