// @vitest-environment node
/** Shapes that Word makes as tall as their text. The heights, in points, are those of Word 365 with Calibri 11. */
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import type { NodeJson } from "@/model/document";
import { startSession, type Session } from "./session";

let session: Session;
beforeAll(async () => {
  session = await startSession();
}, 60_000);
afterAll(() => session?.close());
afterEach(() => expect(session.errors.splice(0)).toEqual([]));

const page = () => session.page;
const ROOM = { t: 45720, r: 91440, b: 45720, l: 91440 };
const line = (text: string, space = 0, size?: number): NodeJson => ({
  type: "paragraph", attrs: { spaceBefore: space, spaceAfter: space, line: { value: 240, rule: "auto" } },
  content: [{ type: "text", text, marks: [{ type: "font", attrs: { name: "Calibri" } }, { type: "size", attrs: { value: size ?? 22 } }] }],
});
const lines = (count: number, space?: number, size?: number) => Array.from({ length: count }, (_, index) => line(`Line ${index + 1}`, space, size));
/** 120 points wide, as a file has it. */
const shape = (content: NodeJson[], more = {}): NodeJson => ({
  type: "shape", attrs: { geometry: "rect", width: 1524000, height: 762000, fit: ROOM, textDoc: { type: "doc", content }, ...more },
});
const open = (object: NodeJson) => page().evaluate((object) => window.dl.open({ type: "doc", content: [{ type: "paragraph", content: [object] }] }), object);
const height = () => page().evaluate(() => {
  let found = 0;
  window.dl.editor.state.doc.descendants((node) => { if (node.type.name === "shape") found = node.attrs.height / 12700; });
  return found;
});
/** Another text in one transaction, as replacing everything does. */
const change = (content: NodeJson[], more = {}) => page().evaluate(({ content, more }) => {
  const { view, state } = window.dl.editor;
  view.dispatch(state.tr.setNodeMarkup(1, undefined, { ...state.doc.nodeAt(1)!.attrs, textDoc: { type: "doc", content }, ...more }));
}, { content, more });

it("has the height of Word once it is edited, and that of the file before", async () => {
  const room = (all: number) => ({ t: all, r: all, b: all, l: all });
  const cases: [string, NodeJson[], object, number][] = [
    ["shorter", lines(2), {}, 34.05], ["taller", lines(8), {}, 114.6], ["no room", lines(4), { fit: room(0) }, 53.7], ["much room", lines(4), { fit: room(180000) }, 82],
    ["space", lines(3, 200), {}, 87.5], ["thick line", lines(4), { stroke: { color: "000000", width: 76200 } }, 66.9], ["large letters", lines(2, 0, 40), {}, 56.05],
    ["wrapped", [line("one two three four five six seven eight nine ten eleven twelve thirteen")], {}, 47.5],
    // From here Word takes the corners from the height before.
    ["round", lines(4), { geometry: "roundRect" }, 66.8], ["ellipse", lines(3), { geometry: "ellipse" }, 67.2],
  ];
  for (const [name, content, more, wanted] of cases) {
    await open(shape(lines(1), more));
    expect(await height(), name).toBe(60);
    await change(content);
    expect(Math.abs(await height() - wanted), `${name}: ${await height()}`).toBeLessThan(name === "ellipse" ? 1.5 : 1);
  }
}, 30_000);

it("another outline keeps around the text what it had", async () => {
  await open(shape(lines(4), { geometry: "hexagon", height: 963930 }));
  await change(lines(6));
  expect(Math.abs(await height() - 75.9 - 26.85)).toBeLessThan(1);
}, 30_000);

it("grows while it is written, and one undo takes both back", async () => {
  await open(shape(lines(2)));
  await page().locator(".dl-textbox p").last().click();
  await page().keyboard.press("End");
  for (let index = 3; index <= 8; index += 1) {
    await page().keyboard.press("Enter");
    await page().keyboard.type(`Line ${index}`);
  }
  expect(Math.abs(await height() - 114.6)).toBeLessThan(1);
  const seen = () => page().evaluate(() => {
    const [box, text] = [".dl-shape", ".dl-textbox"].map((name) => document.querySelector<HTMLElement>(`#mount ${name}`)!);
    return { all: text.scrollHeight - text.clientHeight, top: text.scrollTop, height: Math.round(box.offsetHeight), lines: text.querySelectorAll("p").length };
  });
  expect(await seen()).toMatchObject({ top: 0, height: 153, lines: 8 });
  expect((await seen()).all).toBeLessThanOrEqual(1);
  while (await height() !== 60) await page().keyboard.press("Control+z");
  expect((await seen()).lines).toBe(2);
  await page().keyboard.press("Control+y");
  expect(await height()).not.toBe(60);
}, 30_000);

it("another width takes another height, and a fixed one stays and goes back to its first line", async () => {
  const text = [line("one two three four five six seven eight nine ten eleven twelve thirteen")];
  await open(shape(text));
  await change(text, { width: 3048000 });
  expect(Math.abs(await height() - 34.05)).toBeLessThan(1);

  await open(shape(lines(9), { fit: null }));
  await page().locator(".dl-textbox p").first().click();
  for (let index = 1; index < 9; index += 1) await page().keyboard.press("ArrowDown");
  await page().keyboard.press("End");
  await page().keyboard.type("!");
  const top = () => page().evaluate(() => document.querySelector("#mount .dl-textbox")!.scrollTop);
  expect(await top()).toBeGreaterThan(20);
  await page().evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect.poll(top).toBe(0);
  expect(await height()).toBe(60);
}, 30_000);
