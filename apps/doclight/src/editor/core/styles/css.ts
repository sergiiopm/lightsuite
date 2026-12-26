/**
 * The stylesheet generated from the document's styles and lists. Text inherits from the
 * page through tables, paragraph and character styles, so CSS inheritance and custom
 * properties give Word's precedence and nothing is computed per paragraph.
 */
import type { DocumentParts, NumberingLevel, RunProps, TableBorders, TableRegion, TableStyleProps } from "@/model/document";
import { replacesSymbolFont } from "../numbering/format";
import { TOGGLE_KEYS, type ToggleKey } from "../props";
import {
  DEFAULT_PARAGRAPH_CLASS, DEFAULT_TABLE_CLASS, charStyleClass, listClass, listLabelClass, paragraphStyleClass,
  tableStyleClass,
} from "./classes";
import { paperCss } from "./colors";
import { borderCss, cellMarginsCss, paragraphCss, runCss, tableBordersCss } from "./declarations";
import { REGION_ORDER, defaultRun, getResolver, isNumbered, type StyleResolver } from "./resolve";
import { twipsCss } from "../units";

const ROOT = ".dl-doc";
const rule = (selector: string, css: string) => (css ? `${selector}{${css}}\n` : "");

// Cells are not positioned: Chromium would paint their shading after the lines of the table, and the programs that show
// a PDF then hide part of them. Only while a border is dragged, for its handle.
export const BASE_CSS = `
.dl-doc,.dl-textbox,.dl-doc .dl-table{--dl-il:0pt;--dl-ir:0pt;--dl-fi:0pt;--dl-sb:0pt;--dl-sa:0pt;--dl-lm:1;--dl-lf:0pt;--dl-pt:0pt;--dl-pr:0pt;--dl-pb:0pt;--dl-pl:0pt;--dl-fr:1.17;font-size:10pt;font-weight:normal;font-style:normal;text-align:left;text-indent:0;letter-spacing:normal;text-transform:none;font-variant-caps:normal}
.dl-doc{position:relative;white-space:pre-wrap;overflow-wrap:break-word;color:var(--dl-auto-color,#000);font-variant-ligatures:none;font-kerning:none}
.dl-doc:focus{outline:none}
.dl-doc p{box-sizing:border-box;position:relative;margin:var(--dl-sb) calc(var(--dl-ir) - var(--dl-pr)) var(--dl-sa) calc(var(--dl-il) + min(var(--dl-fi),0pt) - var(--dl-pl));padding:var(--dl-pt) var(--dl-pr) var(--dl-pb) calc(max(-1*var(--dl-fi),0pt) + var(--dl-pl));text-indent:var(--dl-fi)}
.dl-doc p,.dl-doc p span,.dl-doc p a,.dl-doc p ins,.dl-doc p del{line-height:max(var(--dl-fr)*var(--dl-lm)*1em,var(--dl-lf))}
.dl-doc p.dl-tight-before{margin-top:0}
.dl-doc p.dl-tight-after{margin-bottom:0}
.dl-doc p.dl-join-before{margin-top:0;border-top:var(--dl-between,none)}
.dl-doc p.dl-join-after{margin-bottom:0;border-bottom:none;padding-bottom:var(--dl-sa)}
.dl-doc p.dl-nodeco{text-decoration:none}
.dl-doc p.dl-num::before{content:attr(data-num);box-sizing:border-box;display:inline-block;white-space:pre;text-indent:0;text-decoration:none;min-width:max(-1*var(--dl-fi),0pt);font-weight:var(--dl-lw,inherit);font-style:var(--dl-li,inherit);color:var(--dl-lc,inherit);font-size:var(--dl-ls,inherit);font-family:var(--dl-ln,inherit)}
.dl-doc .dl-table{--dl-ct:0pt;--dl-cr:5.4pt;--dl-cb:0pt;--dl-cl:5.4pt;--dl-bt:none;--dl-bb:none;--dl-bl:none;--dl-br:none;--dl-bh:none;--dl-bv:none;border-collapse:collapse;border-spacing:0;color:var(--dl-auto-color,#000)}
.dl-doc .dl-table.dl-fixed{table-layout:fixed}
.dl-doc .dl-table>tbody>tr>td{box-sizing:border-box;vertical-align:top;padding:var(--dl-ct) var(--dl-cr) var(--dl-cb) var(--dl-cl);border-style:none}
.dl-doc .dl-link{cursor:text;color:inherit;text-decoration:none}
.dl-doc .dl-hidden{display:none}
.dl-doc.dl-show-marks .dl-hidden{display:inline;border-bottom:1px dotted currentColor}
.dl-doc .dl-tab{display:inline-block;white-space:pre;overflow:hidden;text-indent:0;width:35.4pt;height:.6em;line-height:0;vertical-align:baseline}
.dl-doc .dl-tab[data-leader]{background:radial-gradient(circle,currentColor .6pt,transparent .7pt) left bottom/3pt 1.6pt repeat-x}
.dl-doc .dl-tab[data-leader=hyphen]{background:linear-gradient(90deg,currentColor 60%,transparent 0) left 60%/4pt .6pt repeat-x}
.dl-doc .dl-tab[data-leader=underscore]{background:linear-gradient(currentColor,currentColor) left bottom/100% .6pt no-repeat}
.dl-doc .dl-page-break,.dl-doc .dl-column-break{display:inline}
.dl-doc .dl-bookmark{display:inline}
.dl-doc .dl-note-ref{line-height:0;cursor:pointer;vertical-align:baseline;font-size:inherit}
.dl-doc .dl-note-ref::before{content:attr(data-mark)}
.dl-doc .dl-raw-block{margin:4pt 0;padding:4pt 8pt;border:1px dashed currentColor;opacity:.7}
.dl-doc .dl-raw-object{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;border:1px solid var(--dl-object-line,#c4c4c4);background:var(--dl-object,#f6f6f6);color:var(--dl-object-text,#6b6b6b);vertical-align:baseline;contain:layout}
.dl-doc .dl-drawn{display:inline-block;position:relative;background:light-dark(transparent,#fff);text-indent:0;vertical-align:baseline;contain:layout}
.dl-doc :is(.dl-raw-object,.dl-drawn){margin-bottom:var(--dl-below,0)!important}
.dl-doc .dl-drawn.dl-bare{background:none}
.dl-doc .dl-waiting{border-color:transparent;background:none;color:transparent}
.dl-doc .dl-raw-object::before{content:attr(data-label);font:9pt system-ui,sans-serif}
.dl-doc p.dl-dropcap{float:left;padding-right:3pt;margin-bottom:0}
.dl-doc p.dl-dropcap-margin{float:none;position:absolute;right:100%}
.dl-doc .dl-math math{font-family:"Cambria Math","STIX Two Math",math}
.dl-doc .dl-shape,.dl-doc .dl-image-box,.dl-doc .dl-math{display:inline-block;position:relative;text-indent:0;vertical-align:baseline}
.dl-doc .dl-math[data-display]{display:block;text-align:center}
.dl-doc .dl-textbox{position:absolute;inset:0;overflow:hidden;padding:3.6pt 7.2pt;box-sizing:border-box;white-space:pre-wrap}
.dl-doc .dl-float-left{float:left}
.dl-doc .dl-float-right{float:right}
.dl-doc .dl-float-block{display:block;clear:both}
.dl-doc .dl-float-free{position:absolute;z-index:1}
.dl-doc .dl-float-behind{position:absolute;z-index:-1}
.dl-doc .dl-resize{position:absolute;width:8px;height:8px;margin:-4px;box-sizing:border-box;border:1px solid var(--dl-accent,#2563eb);background:#fff;border-radius:50%}
.dl-doc .ProseMirror-selectednode{outline:1.5px solid var(--dl-accent,#2563eb)}
.dl-doc .selectedCell::after{content:"";position:absolute;inset:0;background:var(--dl-accent,#2563eb);opacity:.16;pointer-events:none}
.dl-doc.resize-cursor .dl-table>tbody>tr>td{position:relative}
.dl-doc .column-resize-handle{position:absolute;right:-2px;top:0;bottom:0;width:4px;background:var(--dl-accent,#2563eb);pointer-events:none;z-index:2}
.dl-doc.resize-cursor{cursor:col-resize}
.dl-doc .dl-ins{color:var(--dl-insertion,#0b6b4f);text-decoration:underline}
.dl-doc .dl-del{color:var(--dl-deletion,#b42318);text-decoration:line-through}
.dl-doc .dl-row-ins>td{box-shadow:inset 0 0 0 99em rgb(22 163 74/.1)}
.dl-doc .dl-row-del>td{box-shadow:inset 0 0 0 99em rgb(220 38 38/.1)}
.dl-doc .dl-mark-ins::after,.dl-doc .dl-mark-del::after{content:"¶";color:var(--dl-insertion,#0b6b4f);text-decoration:underline}
.dl-doc .dl-mark-del::after{color:var(--dl-deletion,#b42318);text-decoration:line-through}
.dl-doc p:is(.dl-mark-ins,.dl-mark-del):has(>br:only-child)::after{position:absolute;margin-top:calc(-1*max(var(--dl-fr)*var(--dl-lm)*1em,var(--dl-lf)))}
.dl-doc .dl-comment{background-color:var(--dl-comment,rgb(250 204 21/.3))}
.dl-doc .dl-comment.dl-active{background-color:var(--dl-comment-active,rgb(250 204 21/.65))}
.dl-doc .dl-find{background-color:var(--dl-find,#fde68a)}
.dl-doc .dl-find-current{background-color:var(--dl-find-current,#fb923c)}
.dl-doc[data-view=final] .dl-del,.dl-doc[data-view=original] .dl-ins{display:none}
.dl-doc[data-view=final] .dl-ins,.dl-doc[data-view=original] .dl-del{color:inherit;text-decoration:none}
.dl-doc[data-view=final] p::after,.dl-doc[data-view=original] p::after{content:none}
`;

const TOGGLE_OFF: Partial<Record<ToggleKey, string>> = {
  bold: "font-weight:normal;", italic: "font-style:normal;", caps: "text-transform:none;",
  smallCaps: "font-variant-caps:normal;",
};

/** Two style levels that both switch a toggle on cancel each other. */
function toggleRules(resolver: StyleResolver): string {
  const { styles, defaultParagraphStyle } = resolver.sheet;
  const all = Object.values(styles);
  let css = "";
  for (const key of TOGGLE_KEYS) {
    const off = TOGGLE_OFF[key];
    if (!off) continue;
    const paragraphs = all
      .filter((style) => style.type === "paragraph" && resolver.style(style.id).run[key])
      .flatMap((style) => [
        `.${paragraphStyleClass(style.id)}`,
        ...(style.id === defaultParagraphStyle ? [`.${DEFAULT_PARAGRAPH_CLASS}`] : []),
      ]);
    if (!paragraphs.length) continue;
    const inside = `:is(${paragraphs.join(",")})`;
    const characters = all.filter((style) => style.type === "character" && resolver.style(style.id).run[key]);
    if (characters.length) {
      css += rule(`${ROOT} ${inside} :is(${characters.map((style) => `.${charStyleClass(style.id)}`).join(",")})`, off);
    }
    const cells: string[] = [];
    for (const style of all) {
      if (style.type !== "table") continue;
      const { run, table } = resolver.tableStyle(style.id);
      const selector = `.${tableStyleClass(style.id)}`;
      if (run[key]) cells.push(selector);
      for (const [region, props] of Object.entries(table.regions ?? {})) {
        if (props.run?.[key]) cells.push(`${selector}>tbody>tr>.tr-${region}`);
      }
    }
    if (cells.length) css += rule(`${ROOT} :is(${cells.join(",")}) ${inside}`, off);
  }
  return css;
}

function edgeBorders(borders: TableBorders | undefined, region: TableRegion): string {
  if (!borders) return "";
  const isRow = /Row|Horz/.test(region);
  let css = "";
  const add = (side: string, border: TableBorders["top"]) => {
    if (border) css += `border-${side}:${borderCss(border)};`;
  };
  add("top", borders.top);
  add("bottom", borders.bottom);
  if (isRow) {
    add("left", borders.insideV);
    add("right", borders.insideV);
  } else {
    add("left", borders.left);
    add("right", borders.right);
    if (!borders.top) add("top", borders.insideH);
    if (!borders.bottom) add("bottom", borders.insideH);
  }
  return css;
}


function cellBorderRules(table: string): string {
  const cell = `${ROOT} ${table}>tbody>tr>td`;
  return (
    rule(cell, `border-top:var(--dl-bh);border-bottom:var(--dl-bh);border-left:var(--dl-bv);border-right:var(--dl-bv);`) +
    rule(`${cell}.e-t`, "border-top:var(--dl-bt);") +
    rule(`${cell}.e-b`, "border-bottom:var(--dl-bb);") +
    rule(`${cell}.e-l`, "border-left:var(--dl-bl);") +
    rule(`${cell}.e-r`, "border-right:var(--dl-br);")
  );
}

const isDrawn = (border: TableBorders["top"]): boolean => Boolean(border) && border!.style !== "nil" && border!.style !== "none";

/** The line of the header and of the total crosses a first or last column that says it has no borders. */
function rowLines(cell: string, regions: TableStyleProps["regions"]): string {
  let css = "";
  for (const [row, side] of [["firstRow", "bottom"], ["lastRow", "top"]] as const) {
    const line = regions?.[row]?.borders?.[side];
    if (!line || !isDrawn(line)) continue;
    for (const column of ["firstCol", "lastCol"] as const) {
      const own = regions?.[column]?.borders?.[side];
      if (own && !isDrawn(own)) css += rule(`${cell}.tr-${row}.tr-${column}`, `border-${side}:${borderCss(line)};`);
    }
  }
  return css;
}

function tableRules(resolver: StyleResolver, id: string, isDefault: boolean): string {
  const { run, paragraph, table } = resolver.tableStyle(id);
  const selector = isDefault ? `:is(.${tableStyleClass(id)},.${DEFAULT_TABLE_CLASS})` : `.${tableStyleClass(id)}`;
  let css = rule(
    `${ROOT} .dl-table${selector}`,
    runCss(run) + paragraphCss(paragraph) +
      (table.borders ? tableBordersCss(table.borders) : "") +
      (table.cellMargins ? cellMarginsCss(table.cellMargins) : ""),
  );
  // On the cells: on the table it would show around those that have another one.
  if (table.shading) css += rule(`${ROOT} .dl-table${selector}>tbody>tr>td`, `background-color:${paperCss(table.shading, "transparent")};`);
  for (const region of REGION_ORDER) {
    const props = table.regions?.[region];
    if (!props) continue;
    const cell = `${ROOT} .dl-table${selector}>tbody>tr>td.tr-${region}`;
    css += rule(
      cell,
      runCss(props.run ?? {}) + paragraphCss(props.paragraph ?? {}) +
        (props.shading ? `background-color:${paperCss(props.shading, "transparent")};` : "") +
        edgeBorders(props.borders, region),
    );
    if (/Row|Horz/.test(region)) {
      if (props.borders?.left) css += rule(`${cell}.e-l`, `border-left:${borderCss(props.borders.left)};`);
      if (props.borders?.right) css += rule(`${cell}.e-r`, `border-right:${borderCss(props.borders.right)};`);
    }
  }
  return css + rowLines(`${ROOT} .dl-table${selector}>tbody>tr>td`, table.regions);
}

function labelRun(level: NumberingLevel): RunProps {
  if (!replacesSymbolFont(level)) return level.run ?? {};
  const { font: _font, ...run } = level.run ?? {};
  return run;
}

/** Where the text starts after the label: the hanging indent, or the next default tab stop. */
function labelCss(level: NumberingLevel, tabStop: number, indents: { indentLeft?: number; firstLine?: number }): string {
  const hanging = -Math.min(indents.firstLine ?? 0, 0);
  let css = runCss(labelRun(level));
  let gap = hanging;
  if (level.suffix === "tab") {
    if (!hanging) {
      const start = (indents.indentLeft ?? 0) + (indents.firstLine ?? 0);
      gap = (Math.floor(start / tabStop) + 1) * tabStop - start;
    }
    css += `min-width:${twipsCss(gap)};padding-right:3pt;`;
  } else {
    css += `min-width:0;padding-right:${level.suffix === "space" ? ".25em" : "0"};`;
  }
  // The number position is the right edge or the middle of the label.
  if (level.align === "right") css += `width:200pt;margin-left:-200pt;margin-right:${twipsCss(gap)};text-align:right;padding-right:0;`;
  if (level.align === "center") css += `width:200pt;margin-left:-100pt;margin-right:calc(${twipsCss(gap)} - 100pt);text-align:center;padding-right:0;`;
  return css;
}

export function documentCss(parts: DocumentParts): string {
  const resolver = getResolver(parts);
  const { sheet } = resolver;
  const styles = Object.values(sheet.styles);
  let css = rule(
    `${ROOT},.dl-textbox,${ROOT} .dl-table`,
    runCss(defaultRun(sheet), { decoration: false }) + paragraphCss(sheet.defaults.paragraph),
  );

  css += cellBorderRules(".dl-table");
  const isDefaultTable = (name: string) => name.toLowerCase() === "normal table";
  for (const style of styles) if (style.type === "table") css += tableRules(resolver, style.id, isDefaultTable(style.name));
  // Borders set on the table itself win over those of its style's regions.
  css += cellBorderRules(".dl-table.dl-table.dl-table.tb-direct");

  for (const style of styles) {
    if (style.type !== "paragraph") continue;
    const { run, paragraph, paragraphWithoutList } = resolver.style(style.id);
    const selector = style.id === sheet.defaultParagraphStyle
      ? `${ROOT} :is(.${paragraphStyleClass(style.id)},.${DEFAULT_PARAGRAPH_CLASS})`
      : `${ROOT} .${paragraphStyleClass(style.id)}`;
    css += rule(selector, runCss(run) + paragraphCss(paragraph));
    if (isNumbered(paragraph.numbering)) {
      const { indentLeft, firstLine } = { ...sheet.defaults.paragraph, ...paragraphWithoutList };
      css += rule(`${selector}.n-none`, paragraphCss({ indentLeft: indentLeft ?? 0, firstLine: firstLine ?? 0 }));
    }
  }
  if (!sheet.styles[sheet.defaultParagraphStyle]) css += rule(`${ROOT} .${DEFAULT_PARAGRAPH_CLASS}`, "");

  const tabStop = parts.settings.defaultTabStop || 720;
  for (const [numId, list] of Object.entries(parts.numbering.lists)) {
    list.levels.forEach((level, index) => {
      if (level.paragraph) css += rule(`${ROOT} p.${listClass(numId, index)}`, paragraphCss(level.paragraph));
      css += rule(`${ROOT} p.${listLabelClass(numId, index)}::before`, labelCss(level, tabStop, level.paragraph ?? {}));
    });
  }

  for (const style of styles) {
    if (style.type === "character") css += rule(`${ROOT} .${charStyleClass(style.id)}`, runCss(resolver.style(style.id).run));
  }
  css += toggleRules(resolver);

  const resolved = Object.values(parts.comments).filter((comment) => comment.resolved);
  if (resolved.length) {
    css += rule(resolved.map((comment) => `${ROOT} .dl-comment[data-comment="${quoted(comment.id)}"]`).join(","), "background:none;");
  }
  return css;
}

const quoted = (value: string) => value.replace(/["\\\n]/g, "\\$&");
