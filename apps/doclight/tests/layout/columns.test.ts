// @vitest-environment node
/** Floating objects against Word: where every line and object goes, in one column and in several (see columns/make.py). */
import { describe, expect, it } from "vitest";
import { columnsFiles, compare, readPages } from "./columns/compare";
import { cli, readDocx } from "./corpus";
import { browserSuite } from "./suite";

/** Tables with text around them are drawn as part of the text. */
const GAPS = new Set(["23-table-first", "24-table-margin"]);

describe.runIf(cli)("floating objects as in Word", () => {
  const { page } = browserSuite();
  it.each(columnsFiles(readDocx).map((file) => [file.name, file] as const))("%s", async (name, { read, reference }) => {
    const { body, parts } = read();
    const got = await page().evaluate(readPages, [body, parts] as const);
    // What is drawn is what was worked out.
    expect(got.drift).toBeLessThan(0.2);
    expect(got.pages).toBe(reference.pages);
    if (!GAPS.has(name)) expect(compare(reference, got).wrong).toEqual([]);
  });
});
