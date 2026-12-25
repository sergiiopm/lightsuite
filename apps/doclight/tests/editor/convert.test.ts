// @vitest-environment happy-dom
import { Slice } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import {
  blocksToHtml, blocksToMarkdown, blocksToText, createParts, doclightSchema, htmlToBlocks, insertBlocks, looksLikeMarkdown, markdownToDocument,
  ommlToMathml, serializeSlice, setPart, textToDocument, type Converted,
} from "@/editor/core";
import type { NodeJson } from "@/model/document";
import { lastRtfParagraph, rtfPictures, withLastParagraph, withRtfPictures } from "@/editor/core/convert/word-html";
import { Harness, doc, p, t } from "./helpers";

const check = (converted: Converted) => {
  doclightSchema().nodeFromJSON({ type: "doc", content: converted.content }).check();
  return converted;
};
const fromHtml = (html: string, formatting: "merge" | "source" = "merge") => check(htmlToBlocks(html, createParts(), { formatting }));
const roundTrip = (markdown: string) => {
  const { content, parts } = check(markdownToDocument(markdown));
  return blocksToMarkdown(content, parts);
};
/** Style, list position and text of each paragraph. */
const outline = ({ content }: Converted) => content.map((block) => {
  const list = block.attrs?.numbering as { numId: string; level: number } | undefined;
  return [block.attrs?.styleId ?? null, list ? `${list.numId}/${list.level}` : null, blocksToText([{ ...block, attrs: {} }], createParts())];
});

describe("Markdown", () => {
  const samples: Record<string, string> = {
    headings: "# One\n\n## Two **bold**\n\ntext\n",
    emphasis: "a **b** *c* ***d*** ~~e~~ `f*g` <u>h</u> H<sub>2</sub>O\n",
    lists: "- a\n- b\n  - c\n    1. d\n    2. e\n- f\n\n3. x\n4. y\n",
    tasks: "- [ ] todo\n- [x] done\n",
    code: "```\nconst a = `1`;\n\n  indented\n```\n",
    quote: "> one\n>\n> two\n",
    table: "| a | b |\n| --- | ---: |\n| **1** | x\\|y |\n",
    links: "[site](https://a.test/x) and ![alt](img/a.png)\n",
    rule: "a\n\n---\n\nb\n",
    escapes: "1\\. not a list\n\n\\# not a heading\n\n2 \\* 3 \\* 4 snake\\_case\n",
    footnotes: "text[^1] more[^2]\n\n[^1]: first *note*\n[^2]: second\n",
    front: "---\ntitle: x\n---\n\n# T\n",
    comments: "<!-- keep me -->\n\ntext\n",
    breaks: "one\\\ntwo\n",
    continued: "1. one\n\n   more\n2. two\n",
  };
  it.each(Object.entries(samples))("%s survive a round trip", (_name, markdown) => expect(roundTrip(markdown)).toBe(markdown));

  it("is stable on a second pass whatever the input", () => {
    const messy = "Title\n=====\n* a\n* b\n\n  para in item\n\n+ other\n\n1) one\n1) two\n\n<div align=center><b>hi</b></div>\n\n<details>\n\nA  &amp; B\n";
    const once = roundTrip(messy);
    expect(roundTrip(once)).toBe(once);
  });

  it("recognizes Markdown in plain text without false alarms", () => {
    expect(looksLikeMarkdown("# Title\n\nSome **bold** text")).toBe(true);
    expect(looksLikeMarkdown("- a\n- b\n- c")).toBe(true);
    expect(looksLikeMarkdown("Precio - 3 * 4 = 12\n1. algo")).toBe(false);
    expect(looksLikeMarkdown("just a line")).toBe(false);
  });
});

describe("plain text", () => {
  it("round-trips exactly", () => {
    const text = "one\n\n\ttwo\tx\n  three \n";
    const { content, parts } = textToDocument(text);
    expect(blocksToText(content, parts)).toBe(text);
  });
});

describe("HTML from Word", () => {
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0}</style></head><body lang=ES><!--StartFragment-->
<h1>Informe<o:p></o:p></h1>
<p class=MsoNormal>Texto <b>en
negrita</b> y <span style='color:red;font-size:14.0pt;mso-ansi-language:ES'>rojo</span><o:p></o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;</span></span></span><![endif]>Punto</p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:72.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span><span style='mso-list:Ignore'>o<span>&nbsp;</span></span></span><![endif]>Sub</p>
<p class=MsoListParagraph style='mso-list:l1 level1 lfo2'><![if !supportLists]><span><span style='mso-list:Ignore'>a)<span>&nbsp;</span></span></span><![endif]>Letra</p>
<table class=MsoTableGrid border=1 style='border:none'><tr><td width=100 colspan=2 style='border:solid 1pt;background:#D9E2F3'><p class=MsoNormal align=center>A</p></td></tr><tr><td><p>B</p></td><td><p>C</p></td></tr></table>
<!--EndFragment--></body></html>`;

  it("keeps headings, lists with their numbering, and tables", () => {
    const converted = fromHtml(word);
    expect(outline(converted).slice(0, 5)).toEqual([
      ["Heading1", null, "Informe"], [null, null, "Texto en negrita y rojo"], ["ListParagraph", "1/0", "Punto"], ["ListParagraph", "1/1", "Sub"],
      ["ListParagraph", "2/0", "Letra"],
    ]);
    expect(converted.parts.numbering.lists["1"].levels[0].format).toBe("bullet");
    expect(converted.parts.numbering.lists["2"].levels[0]).toMatchObject({ format: "lowerLetter", text: "%1)" });
    const table = converted.content[5];
    expect(table.content![0].content![0].attrs).toMatchObject({ colspan: 2, shading: "D9E2F3" });
    expect(table.content![0].content![0].content![0].attrs).toMatchObject({ align: "center" });
    expect(JSON.stringify(converted.content[1])).not.toContain("color");
    expect(JSON.stringify(fromHtml(word, "source").content[1])).toContain('"value":"FF0000"');
  });
});

describe("what Word adds to its HTML", () => {
  const label = (text: string, font = "") => `<![if !supportLists]><span style='font-family:"${font}",sans-serif'><span style='mso-list:Ignore'>${text}<span>&nbsp; </span></span></span><![endif]>`;
  const item = (level: number, list: string, text: string, font?: string) => `<p class=MsoListParagraph style='mso-list:l1 level${level} ${list}'>${label(text, font)}x</p>`;
  const levels = (converted: ReturnType<typeof fromHtml>, numId = "1") =>
    converted.parts.numbering.lists[numId].levels.map(({ format, text, start }) => [format, text, start]);

  it("reads equations and drops the picture that stands for them", () => {
    const math = `<m:oMathPara><m:oMath><i><span style='font-family:"Cambria Math",serif'><m:r>x</m:r><m:r>&lt;</m:r></span></i><m:rad><m:radPr><m:degHide\n m:val="on"/><span><m:ctrlPr></m:ctrlPr></span></m:radPr><m:deg></m:deg><m:e><m:r><m:rPr><m:sty m:val="p"/></m:rPr>2 a</m:r></m:e></m:rad></m:oMath></m:oMathPara>`;
    const { content } = fromHtml(`<p>Is <!--[if gte msEquation 12]>${math}<![endif]--><![if !msEquation]><span><!--[if gte vml 1]><v:x></v:x><![endif]--><![if !vml]><img src="file:///C:/a.png" alt="pic"><![endif]></span><![endif]> so</p>`);
    expect(content[0].content!.map((node) => node.text ?? node.type)).toEqual(["Is ", "math", " so"]);
    const { omml, display } = content[0].content![1].attrs as { omml: string; display: boolean };
    expect(display).toBe(true);
    expect(omml).toContain('<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg></m:deg>');
    expect(omml.replace(/<w:rPr>.*?<\/w:rPr>/g, "")).toContain('<m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t xml:space="preserve">2 a</m:t></m:r>');
    expect(ommlToMathml(omml, true)).toContain("<mo>&lt;</mo>");
    expect(fromHtml("<p>a<!--[if gte msEquation 12]><m:oMath><m:r>x</m:oMath><![endif]-->b</p>").content[0].content!.map((node) => node.text)).toEqual(["ab"]);
  });

  it("makes notes of the links and the list at the end", () => {
    const ref = (kind: string, id: string, to: string, text: string, own = false) =>
      `<a style='mso-${kind}-id:${id}' href="#_${to}">${own ? text : `<span style='mso-special-character:footnote'><![if !supportFootnotes]>${text}<![endif]></span>`}</a>`;
    const body = (kind: string, id: string, text: string, own = false) =>
      `<div style='mso-element:${kind}' id=${id}><p class=MsoFootnoteText>${ref(kind, id, `${id}ref`, own ? "*" : "[1]", own)} ${text}</p></div>`;
    const converted = fromHtml(`<p>One${ref("footnote", "ftn1", "ftn1", "[1]")} two${ref("footnote", "ftn2", "ftn2", "*", true)} three${ref("endnote", "edn1", "edn1", "[i]")}.</p>
      <div style='mso-element:footnote-list'><hr>${body("footnote", "ftn1", "First <i>note</i>.")}${body("footnote", "ftn2", "Own.", true)}</div>
      <div style='mso-element:endnote-list'><hr>${body("endnote", "edn1", "End.")}</div>`);
    expect(converted.content).toHaveLength(1);
    const refs = converted.content[0].content!.filter((node) => node.type.endsWith("Ref"));
    expect(refs.map((node) => [node.type, node.attrs, node.marks])).toEqual([
      ["footnoteRef", { noteId: "1", customMark: null }, [{ type: "charStyle", attrs: { styleId: "FootnoteReference" } }]],
      ["footnoteRef", { noteId: "2", customMark: "*" }, [{ type: "charStyle", attrs: { styleId: "FootnoteReference" } }]],
      ["endnoteRef", { noteId: "1", customMark: null }, [{ type: "charStyle", attrs: { styleId: "EndnoteReference" } }]],
    ]);
    const text = (note: NodeJson) => note.content!.map((block) => [block.attrs!.styleId, block.content!.map((node) => node.text).join("")]);
    expect(text(converted.parts.footnotes["1"])).toEqual([["FootnoteText", "First note."]]);
    expect(text(converted.parts.footnotes["2"])).toEqual([["FootnoteText", "* Own."]]);
    expect(text(converted.parts.endnotes["1"])).toEqual([["EndnoteText", "End."]]);
  });

  it("reads every level of a label and where the list starts", () => {
    const outlined = fromHtml(item(1, "lfo1", "1.") + item(2, "lfo1", "1.1.") + item(3, "lfo1", "(b)") + item(1, "lfo2", "VII.") + item(1, "lfo3", "c)") + item(2, "lfo4", "Article 2.3") + item(1, "lfo5", "→", "Segoe UI Symbol"));
    expect(levels(outlined).slice(0, 3)).toEqual([["decimal", "%1.", 1], ["decimal", "%1.%2.", 1], ["lowerLetter", "(%3)", 2]]);
    expect(levels(outlined, "2")[0]).toEqual(["upperRoman", "%1.", 7]);
    expect(levels(outlined, "3")[0]).toEqual(["lowerLetter", "%1)", 3]);
    expect(levels(outlined, "4").slice(0, 2)).toEqual([["decimal", "%1.", 2], ["decimal", "Article %1.%2", 3]]);
    expect(outlined.parts.numbering.lists["5"].levels[0]).toMatchObject({ format: "bullet", text: "→", run: { font: "Segoe UI Symbol" } });
    expect(fromHtml(item(1, "lfo1", "·", "Symbol")).parts.numbering.lists["1"].levels[0]).toMatchObject({ format: "bullet", text: "\uf0b7", run: { font: "Symbol" } });
  });

  it("pastes tracked changes as if accepted", () => {
    const ins = (text: string) => `<span class=msoIns><ins cite="mailto:Ana">${text}</ins></span>`;
    const del = (text: string) => `<span class=msoDel><del cite="mailto:Ana">${text}</del></span>`;
    const { content } = fromHtml(`<p>On ${ins("Monday")}${del("Sunday")}.</p><p>${del("Gone.<o:p></o:p>")}</p><p>Joined${del("<o:p></o:p>")}</p><p align=center> to this.<o:p></o:p></p><p><ins>new</ins></p>`);
    expect(content.map((block) => block.content!.map((node) => node.text).join(""))).toEqual(["On Monday.", "Joined to this.", "new"]);
    expect(content[1].attrs).toEqual({ align: "center" });
    expect(JSON.stringify(content.slice(0, 2))).not.toMatch(/underline|strike/);
    expect(content[2].content![0].marks![0].type).toBe("underline");
  });

  it("keeps hidden text, symbols and spaces, and not the look of a style as formatting", () => {
    const { content } = fromHtml(`<p>a <span style='display:none;mso-hide:all'>b</span><span style='mso-spacerun:yes'>&nbsp; </span><span style='font-family:Wingdings;mso-char-type:symbol;mso-symbol-font-family:Wingdings'><span style='mso-char-type:symbol;mso-symbol-font-family:Wingdings'>ü</span></span></p>
      <p class=MsoCaption><i>Figure</i></p><p class=MsoToc2><a href="#_Toc1"><span>One</span><span style='text-decoration:none'><span style='mso-tab-count:1 dotted'>... </span>3</span></a></p>`);
    expect(content[0].content).toEqual([
      { type: "text", text: "a " }, { type: "text", text: "b", marks: [{ type: "hidden", attrs: { on: true } }] }, { type: "text", text: "  " },
      { type: "text", text: "\uf0fc", marks: [{ type: "font", attrs: expect.anything() }] },
    ]);
    expect(content[1]).toMatchObject({ attrs: { styleId: "Caption" }, content: [{ type: "text", text: "Figure" }] });
    expect(content[1].content![0].marks).toBeUndefined();
    expect(content[2].attrs).toEqual({ styleId: "TOC2" });
    expect(content[2].content!.map((node) => node.marks!.map((mark) => mark.type))).toEqual([["link", "charStyle"], ["link"], ["link"]]);
  });

  describe("the last paragraph, which has no mark in the HTML of a whole document", () => {
    const styles = "{\\stylesheet{\\ql Normal;}{\\s1\\ql \\sbasedon0 heading 1;}{\\s30\\li720 List Paragraph;}{\n\\s37\\ql \\i \n\\styrsid10 caption;}}";
    const rtf = (...paragraphs: string[]) =>
      `{\\rtf1{\\fonttbl{\\f3\\froman{\\*\\panose 0505}Symbol;}{\\f46\\fswiss{\\*\\panose 00}Segoe UI Symbol;}}\n${styles}${paragraphs.join("\\par ")}}{\\*\\themedata 5c{\\pard\\ls8}}`;
    const label = (text: string, font = 0) => `{\\listtext\\pard\\plain\\ltrpar \\s30 \\f${font}\\fs22 \\hich\\f${font} ${text}\\tab}`;
    const list = (id: number, level: number) => `\\pard \\ltrpar\\s30\\ql \\fi-360{\\*\\pn \\ilvl0\\ls${id}{\\pntxta .}}\\ls${id}\\ilvl${level}\\adjustright `;
    const paste = (html: string, source: string) => fromHtml(withLastParagraph(`<div><!--StartFragment-->${html}<!--EndFragment--></div>`, () => source));
    const shape = ({ content }: ReturnType<typeof fromHtml>) =>
      content.map((block) => [block.attrs?.styleId ?? null, block.attrs?.numbering ?? null, block.content!.map((node) => node.text).join("")]);

    it("goes on with its list", () => {
      const converted = paste(`${item(1, "lfo2", "1.")}<span style='mso-ansi-language:ES'>Last <b>one</b></span>`,
        rtf(`${label("1.")}${list(2, 0)}{x}`, `${label("1.1.")}${list(2, 1)}{Last one{\\footnote \\pard\\s37 {note\\par }}}`));
      const [first, last] = shape(converted);
      expect(last).toEqual(["ListParagraph", { numId: (first[1] as { numId: string }).numId, level: 1 }, "Last one"]);
      expect(levels(converted).slice(0, 2)).toEqual([["decimal", "%1.", 1], ["decimal", "%1.%2.", 1]]);
    });

    it("has a list of its own", () => {
      const converted = paste("<p class=MsoNormal>One</p>Two", rtf("\\pard\\plain {One}", `${label("\\u8594\\'3f", 46)}${list(4, 0)}{Two}`));
      expect(shape(converted)).toEqual([[null, null, "One"], ["ListParagraph", { numId: "1", level: 0 }, "Two"]]);
      expect(converted.parts.numbering.lists["1"].levels[0]).toMatchObject({ format: "bullet", text: "→", run: { font: "Segoe UI Symbol" } });
    });

    it("has its style and alignment", () => {
      const caption = paste("<p class=MsoNormal>One</p><i>Two</i>", rtf("\\pard {One}", "\\pard\\plain \\ltrpar\\s37\\qc {Two}"));
      expect(caption.content[1]).toEqual({ type: "paragraph", attrs: { styleId: "Caption", align: "center" }, content: [{ type: "text", text: "Two" }] });
      expect(shape(paste("<p class=MsoNormal>One</p>Two", rtf("\\pard {One}", "\\pard\\s1 {Two}")))[1][0]).toBe("Heading1");
    });

    it("stays before the notes, and nothing else changes", () => {
      const notes = "<div style='mso-element:footnote-list'><p>Note</p></div>";
      expect(shape(paste(`<p class=MsoNormal>One</p>Two${notes}`, rtf("\\pard {One}", "\\pard\\s1 {Two}")))).toEqual([[null, null, "One"], ["Heading1", null, "Two"]]);
      const unread = () => { throw new Error("not needed"); };
      // Part of one paragraph, a copy that ends with a mark, and a page that is not from Word.
      for (const html of ["<span style='mso-x:y'>a</span>", "<p class=MsoNormal>a</p>\n<!--EndFragment-->", "<p>a</p>b"]) expect(withLastParagraph(html, unread)).toBe(html);
      const word = "<p class=MsoNormal>a</p>b";
      expect(withLastParagraph(word, () => "")).toBe(word);
      expect(lastRtfParagraph("{\\rtf1 {\\pard")).toBeNull();
    });
  });

  it("takes from the RTF the pictures that the HTML only names", () => {
    const [png, jpeg] = ["89504e470d0a1a0a0001", "ffd8ffe000104a464946"];
    const pict = (kind: string, hex: string, size: number) =>
      `{\\*\\shppict\n{\\pict{\\*\\picprop{\\sp{\\sn a}{\\sv 75}}}\\picscalex50\\picscaley50\\picwgoal${size * 30}\\pichgoal${size * 30}\\${kind}blip\\bliptag-12{\\*\\blipuid 0a0b0c0d0a0b0c0d}${hex.slice(0, 9)}\n${hex.slice(9)}}}{\\nonshppict{\\pict\\picwgoal1\\wmetafile8 \n0102030405060708090a}}`;
    const rtf = `{\\rtf1 {\\sp{\\sn pib}{\\sv ${pict("png", png, 10)}}} text ${pict("jpeg", jpeg, 20)}}`;
    expect(rtfPictures(rtf)).toEqual([{ mime: "image/png", hex: png, width: 150, height: 150 }, { mime: "image/jpeg", hex: jpeg, width: 300, height: 300 }]);
    const image = (size: number) => `<!--[if gte vml 1]><v:imagedata src="file:///C:/x.png"/><![endif]--><img width=${size} height=${size}\nsrc="file:///C:/clip/${size}.png">`;
    const sources = (html: string) => [...withRtfPictures(html, () => rtf).matchAll(/src="([^"]{0,16})/g)].map((match) => match[1]);
    expect(sources(image(10) + image(20))).toEqual(["data:image/png;b", "data:image/jpeg;"]);
    expect(sources(image(20))).toEqual(["data:image/jpeg;"]);
    expect(sources(image(99))).toEqual(["file:///C:/clip/"]);
    expect(withRtfPictures("<p>none</p>", () => { throw new Error("not needed"); })).toBe("<p>none</p>");
  });
});

describe("HTML from other places", () => {
  it("reads Google Docs", () => {
    const converted = fromHtml(`<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr"><span style="font-weight:400">Título</span></h2><p dir="ltr"><span style="font-weight:700;font-style:italic">fuerte</span><span style="font-weight:400"> normal</span></p><ul><li dir="ltr" aria-level="1"><p role="presentation"><span>uno</span></p></li><ul><li aria-level="2"><p><span>dos</span></p></li></ul></ul></b>`);
    expect(outline(converted)).toEqual([["Heading2", null, "Título"], [null, null, "fuerte normal"], ["ListParagraph", "1/0", "uno"], ["ListParagraph", "1/1", "dos"]]);
    expect(converted.content[1].content!.map((node) => node.marks?.map((mark) => mark.type) ?? [])).toEqual([["bold", "italic"], []]);
  });

  it("collapses spaces and splits blocks as a page does", () => {
    const converted = fromHtml("<div>  one\n  <b> two </b> <span>three</span><p>four</p>five<br></div><pre>a\n  b</pre><script>x()</script>");
    expect(outline(converted).map((row) => row[2])).toEqual(["one two three", "four", "five", "a\n  b"]);
  });

  it("nests and mixes lists", () => {
    const converted = fromHtml("<ol start=3><li>a<ul><li>b</li></ul></li><li><p>c</p><p>d</p></li></ol>");
    expect(outline(converted)).toEqual([["ListParagraph", "1/0", "a"], ["ListParagraph", "1/1", "b"], ["ListParagraph", "1/0", "c"], ["ListParagraph", null, "d"]]);
    expect(converted.parts.numbering.lists["1"].levels.slice(0, 2).map((level) => [level.format, level.start])).toEqual([["decimal", 3], ["bullet", 1]]);
  });

  it("drops what is unsafe", () => {
    const json = JSON.stringify(fromHtml(`<a href="javascript:alert(1)">x</a><img src="file:///c:/a.png" alt="foto"><p style="display:none">hidden</p><a href="https://ok.test/?a=1&amp;b=2">y</a>`).content);
    expect(json).not.toMatch(/javascript|file:|hidden/);
    expect(json).toContain("https://ok.test/?a=1&b=2");
  });

  it("handles row spans when counting columns", () => {
    const { content } = fromHtml("<table><tr><td rowspan=2>a</td><td>b</td></tr><tr><td>c</td></tr></table>");
    expect(content[0].attrs!.grid).toHaveLength(2);
  });
});

describe("clean HTML out", () => {
  it("uses tags, nests lists and escapes", () => {
    const { content, parts } = markdownToDocument("# T <x>\n\n- a\n  1. b\n- c\n\n**d** & e");
    expect(blocksToHtml(content, parts)).toBe("<h1>T </h1><ul><li>a<ol><li>b</li></ol></li><li>c</li></ul><p><strong>d</strong> &amp; e</p>");
    expect(blocksToHtml([p([t("<b>", { color: "FF0000" })])], createParts())).toBe('<p><span style="color:#FF0000;">&lt;b&gt;</span></p>');
  });
  it("can be pasted back", () => {
    const source = markdownToDocument("## H\n\n1. a\n2. b\n   - c\n\n| x | y |\n| --- | --- |\n| 1 | 2 |");
    const again = htmlToBlocks(blocksToHtml(source.content, source.parts), createParts());
    expect(blocksToMarkdown(again.content, again.parts)).toBe(blocksToMarkdown(source.content, source.parts));
  });
});

describe("clipboard", () => {
  const paste = (editor: Harness, content: NodeJson[]) => editor.dispatch(insertBlocks(editor.state, editor.state.tr, content));
  it("puts text in the line and blocks as paragraphs", () => {
    const editor = new Harness(doc(p([t("ab", { bold: true })])));
    editor.cursor("ab", 1);
    paste(editor, [p("X")]);
    expect(editor.texts).toEqual(["aXb"]);
    expect(editor.paragraph(0).childCount).toBe(1);
    paste(editor, [p("one"), p("two", { styleId: "Heading1" }), p("three")]);
    expect(editor.texts).toEqual(["aXone", "two", "threeb"]);
    expect(editor.paragraph(1).attrs.styleId).toBe("Heading1");
  });
  it("replaces an empty paragraph and keeps the section end", () => {
    const editor = new Harness(doc(p("", { sectionId: "s1" }), p("z")));
    editor.selectRange(1);
    paste(editor, [p("H", { styleId: "Heading1" }), p("x")]);
    expect(editor.state.doc.children.map((node) => [node.textContent, node.attrs.styleId, node.attrs.sectionId])).toEqual([["H", "Heading1", null], ["x", null, "s1"], ["z", null, null]]);
  });
  it("keeps the paragraph around the cursor when text or blocks go inside it", () => {
    const editor = new Harness(doc(p("ab", { styleId: "Heading1", sectionId: "s1" })));
    editor.cursor("ab", 1);
    paste(editor, [p("x"), p("y")]);
    const outline = () => editor.state.doc.children.map((node) => [node.textContent, node.attrs.styleId, node.attrs.sectionId]);
    expect(outline()).toEqual([["ax", "Heading1", null], ["yb", "Heading1", "s1"]]);
    editor.cursor("yb", 1);
    paste(editor, [p("t"), p("H", { styleId: "Heading2" })]);
    expect(outline().slice(1)).toEqual([["yt", "Heading1", null], ["H", "Heading2", null], ["b", "Heading1", "s1"]]);
  });
  it("serializes a partial selection", () => {
    const editor = new Harness(doc(p("hello"), p("world")));
    editor.select("llo", "wor");
    const slice: Slice = editor.state.selection.content();
    const { html, text } = serializeSlice(slice, editor.parts);
    expect(html).toBe("<p>llo</p><p>wor</p>");
    expect(text).toBe("llo\nwor");
  });
  it("keeps patches undoable with the content", () => {
    const editor = new Harness(doc(p("")));
    const { content, patches } = markdownToDocument("- a", editor.parts);
    editor.selectRange(1).undoable(() => {
      const { tr } = editor.state;
      for (const { path, value } of patches) setPart(editor.state, tr, path, value);
      editor.dispatch(insertBlocks(editor.state, tr, content));
    });
    expect(Object.keys(editor.parts.numbering.lists)).toHaveLength(1);
  });
});

describe("OMML", () => {
  const run = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
  it("writes other alphabets with their own characters", () => {
    const letters = (props: string, text: string) =>
      ommlToMathml(`<m:oMath><m:r><m:rPr>${props}</m:rPr><m:t>${text}</m:t></m:r></m:oMath>`).replace(/<[^>]+>/g, "");
    expect(letters('<m:scr m:val="double-struck"/>', "RA1")).toBe("ℝ𝔸𝟙");
    expect(letters('<m:scr m:val="script"/>', "LA")).toBe("ℒ𝒜");
    expect(letters('<m:scr m:val="fraktur"/><m:sty m:val="b"/>', "g")).toBe("𝖌");
    expect(letters('<m:sty m:val="b"/>', "xβ+2.5")).toBe("𝐱𝛃+𝟐.𝟓");
    expect(letters('<m:sty m:val="bi"/>', "v")).toBe("𝒗");
    expect(letters("", "xβ1")).toBe("xβ1");
  });
  it("converts fractions, roots, scripts and n-ary operators", () => {
    const mathml = ommlToMathml(`<m:oMath><m:f><m:num>${run("a+1")}</m:num><m:den>${run("2")}</m:den></m:f><m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${run("x")}</m:e></m:rad><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${run("i")}</m:sub><m:sup>${run("n")}</m:sup><m:e><m:sSup><m:e>${run("x")}</m:e><m:sup>${run("2")}</m:sup></m:sSup></m:e></m:nary></m:oMath>`);
    expect(mathml).toContain("<mfrac><mrow><mi>a</mi><mo>+</mo><mn>1</mn></mrow><mrow><mn>2</mn></mrow></mfrac>");
    expect(mathml).toContain("<msqrt><mrow><mi>x</mi></mrow></msqrt>");
    expect(mathml).toContain('<munderover><mo largeop="true">∑</mo>');
    expect(mathml).toContain("<msup><mrow><mi>x</mi></mrow><mrow><mn>2</mn></mrow></msup>");
  });
  it("escapes text and tolerates broken XML", () => {
    expect(ommlToMathml(`<m:oMath>${run("a&lt;b")}</m:oMath>`)).toContain("&lt;");
    expect(ommlToMathml("<m:oMath><broken")).toBe("");
  });
});
