// @vitest-environment node
/** Keys with something selected that is not text, against what Word does (see tests/editor/word/press_in_word.py). */
import { describe, expect, it } from "vitest";
import type { DocumentParts, NodeJson } from "@/model/document";
import measured from "../editor/word/objects.json";
import { cli, corpusFiles } from "./corpus";
import { browserSuite } from "./suite";

const { page, keys } = browserSuite();

const FILES: Record<string, string> = { chart: "37-charts-es", smartArt: "36-smartart-en", ole: "38-ole-en" };
const ANCHOR = '<wp:anchor behindDoc="0"><wp:positionH relativeFrom="column"><wp:posOffset>600000</wp:posOffset></wp:positionH>' +
  '<wp:positionV relativeFrom="paragraph"><wp:posOffset>300000</wp:posOffset></wp:positionV><wp:wrapSquare wrapText="bothSides"/>';

/** "before", the first object of a file, "after"; and "second" in another paragraph. */
function withObject(kind: string, floating: boolean): [NodeJson, DocumentParts] {
  const { body, parts } = corpusFiles([FILES[kind]])[0].read();
  const find = (node: NodeJson): NodeJson | null =>
    node.type === "rawInline" && node.attrs!.label === kind ? node : (node.content ?? []).reduce<NodeJson | null>((found, child) => found ?? find(child), null);
  const object = structuredClone(find(body)!);
  if (floating) {
    const xml = String(object.attrs!.xml);
    object.attrs!.xml = kind === "ole"
      ? xml.replace(/(<v:shape\b[^>]*style=")/, "$1position:absolute;margin-left:60pt;margin-top:20pt;")
      : xml.replace(/<wp:inline[^>]*>/, ANCHOR).replace("</wp:inline>", "</wp:anchor>");
  }
  const text = (value: string): NodeJson => ({ type: "text", text: value });
  const line = (...content: NodeJson[]): NodeJson => ({ type: "paragraph", content });
  return [{ type: "doc", content: [line(text("before"), object, text("after")), line(text("second"))] }, parts];
}

/** Text with "/" for the objects, and the selection counted in it as in Word. */
const look = () => page().evaluate(() => {
  const { doc, selection } = harness.view.state;
  const read = (to: number) => doc.textBetween(0, to, "\r", (node) => (/^raw/.test(node.type.name) ? "/" : ""));
  return { text: `${read(doc.content.size)}\r`, at: [read(selection.from).length, read(selection.to).length], doc: JSON.stringify(doc.toJSON()) };
});
const open = async ([body, parts]: ReturnType<typeof withObject>, box = ".dl-raw-object") => {
  await page().evaluate(async ([body, parts]) => {
    await harness.open(body, parts);
    harness.layout.flush();
    harness.view.focus();
  }, [body, parts] as const);
  await page().locator(`.ProseMirror ${box}`).first().click();
  return look();
};
/** Everything back, also what an object keeps of its file. */
const undone = async (before: string) => {
  for (let time = 0; time < 5 && (await look()).doc !== before; time += 1) await keys("Control+z");
  expect((await look()).doc).toBe(before);
};

type Case = { object: string; floating: boolean; keys: string[]; after: [text: string, inline: number, floating: number, at: number[]] };
const word = (measured as unknown as Case[]).filter(({ keys }) => !["ArrowUp", "ArrowDown"].includes(keys[0]));
/**
 * What Word does with a picture. With a chart selected, or a floating file, it ignores the letters, and it
 * replaces a file in the line. Here nothing that is typed gets lost, nor an object by typing.
 */
const pictures = word.filter(({ object }) => object === "picture");

describe.runIf(cli)("keys with an object selected", () => {
  for (const kind of Object.keys(FILES)) {
    for (const { floating, keys: pressed, after } of pictures) {
      // In Word the arrows move a floating object. Here they leave it.
      if (floating && pressed[0].startsWith("Arrow")) continue;
      it(`${kind}, ${floating ? "floating" : "in the line"}: ${pressed.join(" ")}`, async () => {
        const before = await open(withObject(kind, floating));
        expect(before.at).toEqual([6, 7]);
        await keys(...pressed);
        const found = await look();
        const flat = (text: string) => (floating ? text.replace("/", "") : text);
        expect(flat(found.text)).toBe(after[0]);
        expect(found.text.includes("/")).toBe(after[1] + after[2] > 0);
        if (!floating) expect(found.at).toEqual(after[3]);
        await undone(before.doc);
      });
    }
    it(`${kind}: a paste takes its place, and undo brings it back`, async () => {
      const before = await open(withObject(kind, false));
      await page().evaluate(() => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", "new");
        harness.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      });
      expect((await look()).text).toBe("beforenewafter\rsecond\r");
      await undone(before.doc);
    });
  }

  it.each([
    [["a", "b"], "first\rab\r/\rlast\r"], [["Enter"], "first\r\r/\rlast\r"], [["Enter", "a"], "first\r\ra\r/\rlast\r"],
    [["Backspace"], "first\rlast\r"], [["Delete"], "first\rlast\r"], [["ArrowRight", "a"], "first\r/\ralast\r"], [["ArrowLeft", "a"], "firsta\r/\rlast\r"],
  ])("a whole block that is not drawn: %s", async (pressed, text) => {
    const [, parts] = withObject("chart", false);
    const line = (value: string): NodeJson => ({ type: "paragraph", content: [{ type: "text", text: value }] });
    const block: NodeJson = { type: "rawBlock", attrs: { xml: '<w:altChunk r:id="rId9"/>', label: "altChunk", text: "", links: null } };
    const before = await open([{ type: "doc", content: [line("first"), block, line("last")] }, parts], ".dl-raw-block");
    await keys(...pressed);
    expect((await look()).text).toBe(text);
    await undone(before.doc);
  });
});
