// @vitest-environment node
/** Pages of the Word corpus against the ones Word made. Skipped without docx2json (see corpus.ts). */
import { describe, expect, it } from "vitest";
import { cli, corpusFiles, type CorpusFile } from "./corpus";
import { browserSuite } from "./suite";

/** Where Doclight still differs: page breaks that are not exact, at most. */
const KNOWN: Record<string, number> = { "52-long-report-es": 1, "60-300-pages-en": 125 };

const { page, session } = browserSuite();

describe.skipIf(!cli)("Word corpus", () => {
  it("breaks pages where Word does", { timeout: 120_000 }, async () => {
    const queue = corpusFiles();
    const wrong: string[] = [];
    const check = async (target: ReturnType<typeof page>, { name, read, reference }: CorpusFile) => {
      const { body, parts } = read();
      const got = await target.evaluate(async ([body, parts]) => {
        await harness.open(body, parts);
        const { pages, breaks } = harness.exportLayout();
        return { pages, breaks, drift: harness.layout.audit().worst };
      }, [body, parts] as const);
      const places = new Map(got.breaks.map(({ page, paragraph, offset }) => [page, `${paragraph}/${offset}`]));
      const missed = reference.breaks.filter(({ page, paragraph, offset }) => places.get(page) !== `${paragraph}/${offset}`).length;
      if (got.pages !== reference.pages || missed > (KNOWN[name] ?? 0)) wrong.push(`${name}: ${got.pages} pages for ${reference.pages}, ${missed} breaks differ`);
      if (got.drift > 0.4) wrong.push(`${name}: text is ${got.drift} px away from the layout`);
    };
    const work = async (target: ReturnType<typeof page>) => {
      for (let file; (file = queue.shift());) await check(target, file);
    };
    await Promise.all([work(page()), session().open().then(work)]);
    expect(wrong).toEqual([]);
  });
});
