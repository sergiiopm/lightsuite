/** Everything that can happen to a caret: keys at every edge, accents, several slides selected, and texts from Word and the web. */
import assert from "node:assert/strict";
import { hands, place, run, until } from "./harness.mjs";

const p = await place();
const start = async (files) => {
  const t = hands(await p.start(files));
  await t.page.waitForSelector(".script-page .text");
  await t.page.waitForTimeout(400);
  return t;
};
const file = p.file("teclas.pptx");

const empty = async (t) => {
  await t.press("Control+a", "Backspace");
  await t.scriptIs("*");
};
const html = (body, text = "x") => ({ "text/html": `<html><body><!--StartFragment-->${body}<!--EndFragment--></body></html>`, "text/plain": text });

const WORD = `<h1>Informe de <span style='color:red'>mercado</span><o:p></o:p></h1>
<p class=MsoNormal>El mercado <b>abre</b> por
la <i>tarde</i>.<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='margin-left:36.0pt;mso-add-space:auto;text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Uno<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='margin-left:72.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span><span style='mso-list:Ignore'>o<span>&nbsp;&nbsp; </span></span></span><![endif]>Dentro<o:p></o:p></p>
<h2>Cifras<o:p></o:p></h2>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp; </span></span></span><![endif]>Primero<o:p></o:p></p>
<table class=MsoTableGrid border=1><tr><td><p class=MsoNormal><b>Mes</b><o:p></o:p></p></td><td><p class=MsoNormal>Ventas<o:p></o:p></p></td></tr><tr><td><p class=MsoNormal>Mayo</p></td><td><p class=MsoNormal>12</p></td></tr></table>`;

export const failed = await run("type", {
  async "Word: headings are slides, with their lists, tables and styles"(t) {
    await empty(t);
    await t.clip("paste", html(WORD));
    await t.scriptIs("Informe de mercado\nEl mercado abre por la tarde.\n- Uno\n- Dentro\n\n*Cifras\n1. Primero\nMes\tVentas\nMayo\t12");
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll(".blk strong, .blk em, .li[data-level='1']")].map((node) => node.textContent)), ["abre", "tarde", "Dentro"]);
  },
  async "the web: paragraphs are lines, and what is not text stays out"(t) {
    await empty(t);
    await t.clip("paste", html(`<style>p{color:red}</style><h2 class="t"><a href="https://example.org">Un titular</a></h2><div><p>Primer <strong>párrafo</strong></p>\n\n<p>Segundo<br>con salto</p><div></div><ul><li>a<ul><li>b</li></ul></li><li><p>c</p><p>más de c</p></li></ul><script>alert(1)</script><img src="x" onerror="alert(1)"></div><h3>Otro</h3><blockquote>Una cita</blockquote>`));
    await t.scriptIs("Un titular\nPrimer párrafo\nSegundo/con salto\n- a\n- b\n- c\nmás de c\n\n*Otro\nUna cita");
    await empty(t);
    // Documents of Google: all of it inside a "b" that is not bold.
    await t.clip("paste", html(`<b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400">Hola </span><span style="font-weight:700">mundo</span></p><br><p dir="ltr"><span style="font-style:italic">Otra</span></p><ol><li dir="ltr" aria-level="1"><p role="presentation"><span>uno</span></p></li><li dir="ltr" aria-level="2"><p><span>dos</span></p></li></ol></b>`));
    await t.scriptIs("Hola mundo\n\n*Otra\n1. uno\n1. dos");
    assert.deepEqual(await t.page.evaluate(() => [...document.querySelectorAll(".blk strong, .blk em")].map((node) => node.textContent)), ["mundo", "Otra"]);
    await empty(t);
    // Mail: a line in each "div".
    await t.clip("paste", html(`<div dir="ltr">Hola<div>Una línea</div><div><br></div><div>Tras un hueco</div></div>`));
    await t.scriptIs("Hola\nUna línea\n\n*Tras un hueco");
    await empty(t);
    // Code comes line by line, with colors that nobody wants.
    await t.clip("paste", { ...html("<div style='white-space:pre'><div><b>a</b></div></div>", "a = 1\nb = 2"), "vscode-editor-data": "{}" });
    await t.scriptIs("*a = 1\nb = 2");
  },
  async "a word in the middle of a line keeps to it"(t) {
    await empty(t);
    await t.type("Uno");
    await t.press("Enter");
    await t.type("ab");
    await t.press("ArrowLeft");
    await t.clip("paste", html("<span> una <b>palabra</b></span>", " una palabra "));
    await t.type("!");
    await t.scriptIs("*Uno\na una palabra !b");
  },
  async "cut over two slides and put back"(t) {
    const says = (text) => until(async () => (await t.script()).replace("*", "") === text, "").catch(async () => assert.equal((await t.script()).replace("*", ""), text));
    await empty(t);
    await t.clip("paste", { "text/plain": "Uno\nabcd\n\nDos\nefgh\n> nota" });
    await t.press("ArrowLeft", "ArrowLeft", "Shift+ArrowUp", "Shift+ArrowUp", "Shift+Home");
    const before = (await t.script()).replace("*", "");
    const cut = await t.clip("cut");
    await t.scriptIs("*Uno\ngh\n> nota");
    await t.clip("paste", cut);
    await says(before);
    await t.press("Control+z", "Control+z");
    await says(before);
    // Letters over them do the same.
    await t.press("ArrowLeft", "Shift+ArrowUp", "Shift+ArrowUp", "Z");
    await until(async () => /Z/.test(await t.script()), "no letter");
    assert.equal((await t.script()).split("\n\n").length, 1);
    await t.press("Control+z");
    await says(before);
  },
  async "accents, and letters that are put together, also over several slides"(t) {
    await empty(t);
    const cdp = await t.page.context().newCDPSession(t.page);
    const dead = async (letter) => {
      await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Dead", code: "Quote", windowsVirtualKeyCode: 222 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Dead", code: "Quote", windowsVirtualKeyCode: 222 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: letter, text: letter, unmodifiedText: letter, windowsVirtualKeyCode: 65 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: letter, windowsVirtualKeyCode: 65 });
    };
    for (const letter of "áéíóúñü") await dead(letter);
    await t.press("Enter");
    // Slowly enough for the engine to answer in the middle.
    const compose = async (...steps) => {
      for (const text of steps) {
        await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
        await t.page.waitForTimeout(70);
      }
      await cdp.send("Input.insertText", { text: steps.at(-1) });
    };
    await compose("n", "ni", "に", "にほ", "日本");
    await t.type(" x");
    await t.scriptIs("*áéíóúñü\n日本 x");
    await t.slideIs("áéíóúñü|日本 x");
    await t.press("Enter", "Enter");
    await t.type("Dos");
    await t.press("Enter");
    await t.type("abc");
    await t.press("ArrowLeft", "Shift+ArrowUp", "Shift+ArrowUp");
    await compose("k", "か");
    await until(async () => (await t.script()).split("\n\n").length === 1, `two slides are left:\n${await t.script()}`);
    assert.match(await t.script(), /日?本? ?x?か/);
    assert.match(await t.script(), /かc$/);
    await t.press("Enter");
    await t.page.keyboard.insertText("👩‍👩‍👧 emoji");
    await until(async () => (await t.slide()).includes("👩‍👩‍👧 emoji"), "no emoji on the slide");
  },
  async "words go with Ctrl, also at the edges"(t) {
    await empty(t);
    await t.clip("paste", { "text/plain": "Uno\nab cd\nef" });
    await t.press("Home", "Control+Backspace");
    await t.type("|");
    await t.scriptIs("*Uno\nab cd|ef");
    await t.press("Backspace", "Control+Backspace");
    await t.scriptIs("*Uno\nab ef");
    await t.press("Home", "ArrowLeft", "Control+Delete");
    await t.scriptIs("*Unoab ef");
  },
  async "hundreds of keys without a pause, and all of them are in the file"(t) {
    await empty(t);
    let seed = 11;
    const dice = (sides) => { seed = (seed * 48271) % 2147483647; return seed % sides; };
    const others = ["Enter", "Enter", "Enter", "Backspace", "Delete", "Tab", "Shift+Enter", "Shift+Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "Home", "End", "Shift+ArrowLeft", "Shift+ArrowUp", "Control+z", "Control+y", "Control+Enter", "Alt+ArrowUp", "Control+b"];
    // Without accents: Playwright writes them without a key, so they do not wait with the others while something is undone.
    for (let n = 0; n < 700; n++) {
      if (dice(3)) await t.type(["aeiou", "mas ", "lo que", "- ", "x", "9 puestos"][dice(6)]);
      else await t.press(others[dice(others.length)]);
    }
    await t.type("fin");
    await until(async () => (await t.script()).includes("fin"), "the last ones are missing", 40);
    const said = await t.script();
    await t.press("Control+s");
    await t.answer(file);
    await t.clean();
    // Empty lines exist only while one writes.
    const lines = (text) => text.replace("*", "").split("\n").map((line) => line.trimEnd()).filter((line) => !line.startsWith("Es demasiado texto") && !/^(- |1\. )?$/.test(line)).join("\n");
    assert.equal(lines(await t.script()), lines(said));
    await t.stop();
    const next = await start([file]);
    await until(async () => lines(await next.script()) === lines(said), "").catch(async () => assert.equal(lines(await next.script()), lines(said)));
    return next;
  },
}, await start());
await p.clean();
process.exit(failed);
