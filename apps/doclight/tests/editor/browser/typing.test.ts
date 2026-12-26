// @vitest-environment node
/**
 * Long and short scenarios typed with the keyboard, compared with the structure that Word leaves for the same
 * steps, which `word/play_in_word.py` keeps in `word/scenarios.json`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { NodeJson } from "@/model/document";
import scenarios from "../word/scenarios.json";
import { startSession, type Session } from "./session";

let session: Session;
beforeAll(async () => {
  session = await startSession();
}, 60_000);
afterAll(() => session?.close());
afterEach(() => expect(session.errors.splice(0)).toEqual([]));

type Step = [name: string, value?: string | number];
const page = () => session.page;
const press = async (key: string, times = 1) => {
  for (let count = 0; count < times; count += 1) await page().keyboard.press(key);
};
/** What has no key goes through its command. The keyboard goes on from wherever it leaves the cursor. */
const command = (name: string, value: string | number | undefined) => page().evaluate(({ name, value }) => {
  const { core, editor } = window.dl;
  const text = String(value);
  const commands = {
    sectionBreak: () => core.insertSectionBreak("nextPage"),
    image: () => core.insertImage({ media: { id: "red", mime: "image/png", width: 8, height: 8 } }),
    link: () => core.setLink({ href: "https://example.com/" }, text),
    field: () => core.insertField(text, "page", "1"),
    comment: () => core.addComment(text, { name: "Ana" }),
    math: () => core.insertMath(`<m:oMath><m:r><m:t>${text}</m:t></m:r></m:oMath>`),
  };
  core.run(editor, commands[name as keyof typeof commands]());
}, { name, value });

const MOVES = new Set(["left", "right", "selectLeft", "home", "end", "comment"]);

async function play(steps: Step[]) {
  for (const [name, value] of steps) {
    // For 50 ms after an edit ProseMirror does not listen to the caret, which nobody moves that fast.
    if (MOVES.has(name)) await page().waitForTimeout(70);
    const times = Number(value ?? 1);
    if (name === "type") await page().keyboard.type(String(value));
    else if (name === "style") await press(value === "normal" ? "Control+Shift+n" : `Control+Alt+${String(value).at(-1)}`);
    else if (name === "bullets") await page().keyboard.type("- ");
    else if (name === "selectLeft") await press("Shift+ArrowLeft", times);
    else {
      const key = {
        enter: "Enter", tab: "Tab", lineBreak: "Shift+Enter", pageBreak: "Control+Enter", columnBreak: "Control+Shift+Enter", note: "Control+Alt+f",
        bold: "Control+b", endList: "Enter", left: "ArrowLeft", right: "ArrowRight", home: "Home", end: "End", backspace: "Backspace",
      }[name];
      if (key) await press(key, name === "note" ? 1 : times);
      else await command(name, value);
      // Commenting leaves the text selected, and a person goes on after it.
      if (name === "comment") await press("ArrowRight");
    }
    if (MOVES.has(name)) await page().waitForTimeout(30);
  }
}

/** The document as `play_in_word.py` describes that of Word. */
function structure(body: NodeJson, styles: Record<string, { name: string }>) {
  const nameOf = (id: unknown) => styles[String(id)].name.toLowerCase();
  return body.content!.map(({ attrs = {}, content = [] }) => {
    const pieces: [string, string][] = [];
    for (const node of content) {
      const marks = node.marks ?? [];
      const style = marks.find((mark) => mark.type === "charStyle");
      const isBold = marks.some((mark) => mark.type === "bold" && mark.attrs!.on);
      const look = `${marks.some((mark) => mark.type === "link") ? "link " : ""}${style ? `${nameOf(style.attrs!.styleId)} ` : ""}${isBold ? "bold " : ""}`;
      const object = { image: "<image>", footnoteRef: "<note>", field: "<field>", math: "<math>", pageBreak: "<page>", columnBreak: "<column>" }[node.type];
      const [form, text] = object ? ["", object] : [look, node.text ?? { tab: "\t", hardBreak: "<line>" }[node.type] ?? node.type];
      const last = pieces.at(-1);
      if (last?.[0] === form) last[1] += text;
      else pieces.push([form, text]);
    }
    return {
      style: attrs.styleId ? nameOf(attrs.styleId) : "normal", text: pieces.map(([look, text]) => (look ? `${look}|${text}` : text)),
      ...(attrs.numbering ? { list: true } : {}), ...(attrs.sectionId ? { section: true } : {}),
    };
  });
}

const texts = () => page().evaluate(() => window.dl.texts());
const open = (language: string, option: object | false = {}, text = "") => page().evaluate(({ language, option, text }) => {
  const { build, core } = window.dl;
  const parts = core.createParts();
  parts.styles.defaults.run.lang = language;
  (window as unknown as { corrections: object | false }).corrections = option;
  window.dl.open(build.doc(build.p(text)), parts, {
    autoCorrect: () => (window as unknown as { corrections: object | false }).corrections,
  });
  window.dl.select(1 + text.length);
}, { language, option, text });

describe("corrections while typing", () => {
  it.each([
    ["es-ES", `a "b" 'c' d'e ("f") k... (c) (R) (tm)`, "a “b” ‘c’ d’e (“f”) k… © ® ™"],
    ["en-US", `"It's" one--two and three - four -- five. `, "“It’s” one—two and three – four – five. "],
    ["fr-FR", `a "b" l'eau`, "a \u00ab\u00a0b\u00a0\u00bb l’eau"],
    ["de-DE", `"a" 'b' geht's`, "„a“ ‚b‘ geht’s"],
    ["de-CH", `"a"`, "\u00aba\u00bb"],
    ["sv-SE", `"a"`, "”a”"],
    ["pl-PL", `"a"`, "„a”"],
    ["en-US", `ls --help -a https://a.test/b--c 1-2 .... a-b `, "ls --help -a https://a.test/b--c 1-2 …. a-b "],
  ])("%s %s", async (language, typed, expected) => {
    await open(language);
    await page().keyboard.type(typed);
    expect(await texts()).toEqual([expected]);
  });

  it("undoes each one, and only it, with one Ctrl+Z", async () => {
    for (const [typed, corrected] of [['one "', "one “"], ["one...", "one…"], ["(c)", "©"], ["one--two ", "one—two "], ["one - two ", "one – two "]]) {
      await open("en-US");
      await page().keyboard.type(typed);
      expect(await texts()).toEqual([corrected]);
      await press("Control+z");
      expect(await texts()).toEqual([typed]);
      await page().keyboard.type("x y ");
      expect(await texts()).toEqual([`${typed}x y `]);
      await press("Control+z");
      expect(await texts()).toEqual([typed]);
      await press("Control+z");
      expect(await texts()).toEqual([""]);
    }
    await open("en-US");
    await page().keyboard.type('"one" two');
    await press("Control+z");
    expect(await texts()).toEqual(["“one”"]);
    await press("Control+z");
    expect(await texts()).toEqual(['“one"']);
  });

  it("ends a word with Enter too, and keeps the formatting", async () => {
    await open("en-US");
    await press("Control+b");
    await page().keyboard.type('one -- "two"');
    await press("Enter");
    await page().keyboard.type("three");
    expect(await texts()).toEqual(["one – “two”", "three"]);
    const marks = await page().evaluate(() => {
      const found: string[] = [];
      window.dl.editor.state.doc.descendants((node) => { if (node.isText) found.push(node.marks.map((mark) => mark.type.name).join()); });
      return found;
    });
    expect(marks).toEqual(["bold", "bold"]);
  });

  it("capitals are off until asked for, and the setting applies at once", async () => {
    await open("es-ES");
    await page().keyboard.type("hola. adiós ");
    expect(await texts()).toEqual(["hola. adiós "]);
    await open("es-ES", { capitals: true });
    await page().keyboard.type("hola, el Sr. pérez vino p. ej. ayer. iPhone sí. ¿qué tal? bien");
    await press("Enter");
    await page().keyboard.type("otra cosa");
    expect(await texts()).toEqual(["Hola, el Sr. pérez vino p. ej. ayer. iPhone sí. ¿Qué tal? Bien", "Otra cosa"]);
    await page().evaluate(() => { (window as unknown as { corrections: object | false }).corrections = false; });
    await page().keyboard.type(' "a"...');
    expect((await texts())[1]).toBe('Otra cosa "a"...');
  });

  it("leaves code alone, and with tracked changes only what was typed is new", async () => {
    await open("en-US");
    await page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.setParagraphStyle("Code")));
    await page().keyboard.type('x = "a" - 1 ');
    expect(await texts()).toEqual(['x = "a" - 1 ']);
    await open("en-US", {}, "old");
    await page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.setTrackChanges(true)));
    await page().keyboard.type(' "new"...');
    const pieces = () => page().evaluate(() => {
      const found: string[] = [];
      window.dl.editor.state.doc.descendants((node) => { if (node.isText) found.push(`${node.text}/${node.marks.map((mark) => mark.type.name).join()}`); });
      return found;
    });
    expect(await pieces()).toEqual(["old/", " “new”…/insertion"]);
    await press("Control+z");
    expect(await pieces()).toEqual(["old/", " “new”.../insertion"]);
  });

  it("works inside a shape, with the undo of the document", async () => {
    await open("en-US");
    await page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.insertShape()));
    await page().waitForTimeout(550);
    await page().locator(".dl-textbox").click();
    await page().keyboard.type('say "hi"');
    expect(await page().locator(".dl-textbox").innerText()).toBe("say “hi”");
    await press("Control+z");
    expect(await page().locator(".dl-textbox").innerText()).toBe('say “hi"');
  });
});

describe("a selected object", () => {
  it("is not replaced by typing, which goes before it", async () => {
    await open("en-US", {}, "one");
    await command("image", undefined);
    await page().keyboard.type("X");
    await page().evaluate(() => window.dl.selectNode("image"));
    await page().keyboard.type("two");
    const shape = () => page().evaluate(() => window.dl.editor.state.doc.children.map((node) => node.children.map((child) => child.text ?? child.type.name)));
    expect(await shape()).toEqual([["onetwo", "image", "X"]]);
    await page().evaluate(() => window.dl.selectNode("image"));
    await press("Enter");
    expect(await shape()).toEqual([["onetwo"], ["image", "X"]]);
    await page().locator(".ProseMirror img, .ProseMirror .dl-image").first().click();
    expect(await page().evaluate(() => window.dl.core.getContext(window.dl.editor.state).kind)).toBe("image");
    await press("Delete");
    expect(await shape()).toEqual([["onetwo"], ["X"]]);
  });

  it("typing at the end of a field stays out of it", async () => {
    await open("en-US", {}, "page ");
    await command("field", "PAGE");
    await press("ArrowLeft");
    await page().waitForTimeout(70);
    await press("End");
    await page().waitForTimeout(30);
    await page().keyboard.type("!");
    expect(await page().evaluate(() => window.dl.editor.state.doc.firstChild!.children.map((child) => [child.type.name, child.textContent]))).toEqual([["text", "page "], ["field", "1"], ["text", "!"]]);
  });
});

describe("a double click on a word", () => {
  it.each([false, true])("leaves out the space that Windows adds, tracking %s", async (tracking) => {
    await open("es-ES", {}, "es de 900 euros");
    if (tracking) await page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.setTrackChanges(true)));
    // Headless Chromium leaves the space out by itself, so the selection of WebView2 is made by hand.
    await page().evaluate(() => {
      const text = document.createTreeWalker(document.querySelector(".ProseMirror p")!, NodeFilter.SHOW_TEXT).nextNode()!;
      getSelection()!.setBaseAndExtent(text, 6, text, 10);
      text.parentElement!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(await page().evaluate(() => getSelection()!.toString())).toBe("900");
    await page().keyboard.type("950");
    if (tracking) await page().evaluate(() => window.dl.core.run(window.dl.editor, window.dl.core.acceptAllChanges));
    expect(await texts()).toEqual(["es de 950 euros"]);
  });
});

describe("typing as a person does leaves what Word leaves", () => {
  it.each(scenarios)("$name", async ({ steps, word }) => {
    await page().evaluate(() => {
      const { build } = window.dl;
      window.dl.open(build.doc(build.p()));
      window.dl.select(1);
    });
    // Just after opening, headless Chromium ignores Home.
    if (steps.some(([name]) => name === "home")) await page().waitForTimeout(300);
    await play(steps as Step[]);
    const { body, styles } = await page().evaluate(() => {
      const { core, editor } = window.dl;
      return { body: editor.getJSON() as NodeJson, styles: core.getParts(editor.state).styles.styles };
    });
    expect(structure(body, styles)).toEqual(word);
  }, 30_000);
});
