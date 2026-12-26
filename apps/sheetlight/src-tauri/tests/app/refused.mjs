/** What Excel does not take is refused in every way in, and the pastes that read the clipboard by themselves. */
import assert from "node:assert/strict";
import { until } from "./harness.mjs";

export const refused = {
  async "G1 what Excel could not open is refused, wherever it comes from"({ start }) {
    const app = await start();
    const { page, keys, dialog } = app;
    const bar = page.locator("textarea").first();
    /** Waits for the message, and leaves the cell as it was. */
    const answer = async (says) => {
      await dialog.waitFor();
      assert.match(await dialog.textContent(), says);
      await keys.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await keys.press("Escape");
    };
    await app.go("C5");
    await keys.press("Alt+=");
    await until(async () => (await bar.inputValue()) === "=SUMA()", "no proposal");
    await keys.press("Enter");
    await answer(/A SUMA le faltan argumentos/);
    assert.equal(await app.read("C5"), "");
    for (const [formula, says] of [["=BUSCARV(A1)", /al menos 3/], ["=HOY(1)", /no lleva argumentos/], ["=SI(1;2;3;4)", /3 como máximo/]]) {
      await keys.type(formula);
      await keys.press("Enter");
      await answer(says);
      assert.equal(await app.read("C5"), "");
    }
    await bar.click();
    await bar.fill(`=A1&"${"x".repeat(256)}"`);
    await keys.press("Enter");
    await answer(/255 caracteres/);
    assert.equal(await app.read("C5"), "");
    // Over several cells at once.
    await app.go("C5:C7");
    await keys.type("=ABS(1;2)");
    await keys.press("Control+Enter");
    await answer(/1 como máximo/);
    assert.equal(await app.read("C6"), "");
    // By replacing.
    await app.type("A1", "=SUMA(1;2)");
    await keys.press("Control+h");
    const find = page.locator(".find");
    await find.locator("input").nth(0).fill("SUMA");
    await find.locator("input").nth(1).fill("ABS");
    await find.getByRole("button", { name: "Reemplazar todo" }).click();
    await until(async () => /ABS tiene demasiados argumentos/.test(await app.said()), "it was replaced");
    await keys.press("Escape");
    assert.equal(await app.read("A1"), "=SUMA(1;2)");
    // By pasting.
    await app.go("D1");
    const paste = (text) => page.evaluate((given) => {
      const data = new DataTransfer();
      data.setData("text/plain", given);
      document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
    await paste(`a\t${"y".repeat(32_768)}`);
    await until(async () => /32\.767/.test(await app.said()), "it was pasted");
    assert.equal(await app.read("D1"), "");
    await app.go("D1");
    await paste(`a\t${"y".repeat(32_767)}`);
    await until(async () => (await app.read("D1")) === "a", "what fits is not pasted");
    assert.deepEqual(app.errors, []);
  },

  async "E4 values, paste special and Paste of the menu paste"({ start }) {
    const app = await start();
    const { page, keys, dialog } = app;
    await app.type("A1", "4");
    await app.type("A2", "=A1*2");
    await app.go("A2");
    await keys.press("Control+c");
    await app.go("C2");
    await keys.press("Control+Shift+v");
    await until(async () => (await app.read("C2")) === "8", "Paste values did nothing");
    await app.go("D2");
    await keys.press("Control+Alt+v");
    await dialog.waitFor();
    await dialog.getByText("Valores", { exact: true }).click();
    await keys.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await until(async () => (await app.read("D2")) === "8", "paste special did nothing");
    await app.clickCell("E2", { button: "right" });
    await page.getByRole("menuitem", { name: /^Pegar(?! valores| especial)/ }).first().click();
    await until(async () => (await app.read("E2")) === "=E1*2", "Paste of the menu did nothing");
    // And what other programs copy, which only the clipboard has.
    await page.evaluate(() => navigator.clipboard.writeText("uno\tdos"));
    await app.go("A5");
    await keys.press("Control+Shift+v");
    await until(async () => (await app.read("B5")) === "dos", "a text of others is not pasted");
    assert.deepEqual(app.errors, []);
  },
};
