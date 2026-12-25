import { afterAll, beforeAll, expect, it } from "vitest";
import { openFeatures, type FeaturePage } from "./session";

let f: FeaturePage;
beforeAll(async () => {
  f = await openFeatures({ width: 1280, height: 860 });
  await f.page.evaluate(async () => { const { p, doc } = window.h.content; await window.h.open(doc(p("La solución es "), p("Fin"))); window.h.caret("La solución es ", 15); });
}, 90_000);
afterAll(() => f?.close(), 40_000);
const press = (key: string) => f.page.keyboard.press(key);
const type = (text: string) => f.page.keyboard.type(text);
const run = (id: string) => f.page.evaluate((command) => void window.h.run(command), id);
const math = () => f.page.evaluate(() => {
  const all: { omml: string; display: boolean }[] = [];
  window.h.editor.state.doc.descendants((node) => { if (node.type.name === "math") all.push(node.attrs as never); });
  return all;
});

it("writes an equation with the keyboard and the palette, and edits it", async () => {
  await run("insert.equation");
  await f.page.locator(".fx-math-source:focus").waitFor();
  await type("x=");
  await f.page.getByRole("button", { name: "\\frac{}{}" }).click();
  await type("-b\\pm\\sqrt{b^2-4ac}");
  await press("Tab");
  await type("2a");
  await f.shot("equation");
  expect(await f.page.locator(".fx-math-preview math").count()).toBe(1);
  await press("Enter");
  await expect.poll(async () => (await math())[0]?.omml).toMatch(/<m:f>.*<m:rad>/s);
  // Later than the 500 ms that join two changes in one undo step.
  await f.page.waitForTimeout(550);
  await f.page.evaluate(() => window.h.selectNode("math"));
  await run("equation.edit");
  const source = f.page.locator(".fx-math-source");
  await source.waitFor();
  expect((await source.inputValue()).replace(/\s/g, "")).toMatch(/^x=\\frac\{-b\\pm\\sqrt\{b\^\{?2\}?-4ac\}\}\{2a\}$/);
  await f.page.getByRole("tab", { name: "Griego" }).click();
  await f.shot("equation-greek");
  await source.fill("\\frac{a}{");
  await f.page.locator(".ui-note[data-error]").waitFor();
  expect(await f.page.getByRole("button", { name: "Guardar" }).isDisabled()).toBe(true);
  await source.fill("e^{i\\pi}+1=0");
  await f.page.getByText("Centrada en su propia línea").click();
  await f.page.getByRole("button", { name: "Guardar" }).click();
  await expect.poll(async () => (await math())[0]).toMatchObject({ display: true });
  expect((await math())[0].omml).toContain("π");
  await f.page.evaluate(() => void window.h.undo());
  expect((await math())[0].omml).toContain("m:rad");
  expect(f.errors).toEqual([]);
}, 20_000);
