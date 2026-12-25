// @vitest-environment node
/** Pages of the Word corpus against the ones Word made. Says it when it cannot run (see corpus.ts and office-fonts.ts). */
import { describe, expect, it } from "vitest";
import { cli, corpusFiles, type CorpusFile } from "./corpus";
import { CLOUD_FONTS, cloudFonts, hasCloudFonts } from "./office-fonts";
import { browserSuite } from "./suite";

const noCli = "docx2json is not built. Run: cargo build --release --manifest-path crates/docx/Cargo.toml --bins";
const noFonts = `Office has not downloaded ${CLOUD_FONTS.join(", ")} on this PC. Open a document in Aptos in Word`;
/** A test that does not run must not look like one that passed. */
const missing = [!cli && `NO page was compared with Word: ${noCli}`, cli && !hasCloudFonts && `The Aptos documents were NOT compared with Word: ${noFonts}`];
for (const reason of missing) if (reason) console.warn(`\n[word.test.ts] SKIPPED. ${reason}\n`);

const isCloud = ({ name }: CorpusFile) => name.includes("aptos");
const { page, session } = browserSuite();
type Target = ReturnType<typeof page>;

async function differences(target: Target, { name, read, reference }: CorpusFile): Promise<string[]> {
  const { body, parts } = read();
  const got = await target.evaluate(async ([body, parts]) => {
    await harness.core.loadFonts(harness.core.usedFonts(body, parts));
    await harness.open(body, parts);
    const { pages, breaks } = harness.exportLayout();
    return { pages, breaks, drift: harness.layout.audit().worst };
  }, [body, parts] as const);
  const places = new Map(got.breaks.map(({ page, paragraph, offset }) => [page, `${paragraph}/${offset}`]));
  const missed = reference.breaks.filter(({ page, paragraph, offset }) => places.get(page) !== `${paragraph}/${offset}`).length;
  return [
    ...(got.pages !== reference.pages || missed ? [`${name}: ${got.pages} pages for ${reference.pages}, ${missed} breaks differ`] : []),
    ...(got.drift > 0.4 ? [`${name}: text is ${got.drift} px away from the layout`] : []),
  ];
}

describe.skipIf(!cli)(cli ? "Word corpus" : `Word corpus, SKIPPED: ${noCli}`, () => {
  it("breaks pages where Word does", { timeout: 120_000 }, async () => {
    const queue = corpusFiles().filter((file) => !isCloud(file));
    const wrong: string[] = [];
    const work = async (target: Target) => {
      for (let file; (file = queue.shift());) wrong.push(...await differences(target, file));
    };
    await Promise.all([work(page()), session().open().then(work)]);
    expect(wrong).toEqual([]);
  });

  it.skipIf(!hasCloudFonts)(`breaks pages where Word does with the fonts of Office${hasCloudFonts ? "" : `, SKIPPED: ${noFonts}`}`, { timeout: 60_000 }, async () => {
    const target = await session().open();
    await target.evaluate(([fonts]) => harness.core.declareFonts(fonts.map((font) => font!)), [cloudFonts]);
    const files = corpusFiles().filter(isCloud);
    expect(files.length).toBeGreaterThanOrEqual(3);
    const wrong: string[] = [];
    for (const file of files) wrong.push(...await differences(target, file));
    expect(wrong).toEqual([]);
  });

  it("stays close to Word on a PC without the fonts of Office", { timeout: 60_000 }, async () => {
    const target = await session().open();
    await target.evaluate((names) => harness.core.declareFonts(names.map((name) => ({ name, installed: false, faces: [] }))), CLOUD_FONTS);
    for (const file of corpusFiles().filter(isCloud)) {
      const { body, parts } = file.read();
      const pages = await target.evaluate(async ([body, parts]) => {
        await harness.open(body, parts);
        return harness.exportLayout().pages;
      }, [body, parts] as const);
      expect(Math.abs(pages - file.reference.pages), `${file.name}: ${pages} pages`).toBeLessThanOrEqual(1);
    }
  });
});
