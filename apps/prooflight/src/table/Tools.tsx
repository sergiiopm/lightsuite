/** The bar for the pages that are chosen, for what is carried and to join. */
import { useRef, useState } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { FileName } from "@/shell/FileName";
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from "@/ui";
import { activePaper, getPaper, papers, usePaper } from "~/app/session";
import { Gap, Push, whole } from "~/shell/Bar";
import { Glyph } from "~/shell/Glyph";
import { Tool } from "~/shell/Tool";
import { begin, carrying } from "./carry";
import { pickAndJoin } from "./commands";
import { choose, numbersOf, pagesOf, placed, readPages, written } from "./sheets";

export function JoinMenu() {
  const { list, active } = useStore(papers);
  const can = usePaper(({ may }) => may.pages, false);
  const others = list.filter(({ key }) => key !== active);
  return (
    <Menu label={t("table.joinHere")} className="join-menu" trigger={(props) => (
      <IconButton label={t("table.join")} text={t("table.joinShort")} caret disabled={!can} className="keep" data-command="table.join" {...props}><Glyph name="join" /></IconButton>
    )}>
      <MenuLabel>{t("table.joinHere")}</MenuLabel>
      {others.map(({ key, title }) => (
        <MenuItem key={key} onSelect={() => { const paper = activePaper(); if (paper) { begin(paper, { kind: "tab", key }, true); paper.focus(); } }}><FileName name={title} /><small>{pagesOf(getPaper(key)?.sheets.length ?? 0)}</small></MenuItem>
      ))}
      <MenuItem onSelect={() => { const paper = activePaper(); if (paper) void pickAndJoin(paper); }}>{t("table.joinDisk")}</MenuItem>
      <MenuSeparator />
      <p className="menu-say">{t("table.joinHint")}</p>
    </Menu>
  );
}

export function PagesTools() {
  const numbers = usePaper((paper) => numbersOf(paper), []);
  const total = usePaper(({ sheets }) => sheets.length, 0);
  const [text, setText] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const good = text === null || readPages(text, total) !== null;
  return (
    <>
      <span className="where">{pagesOf(numbers.length)}</span>
      <input ref={field} className="ui-input pages-field" autoComplete="off" spellCheck={false} aria-label={t("table.field")} aria-invalid={!good || undefined} value={text ?? written(numbers)}
        onFocus={(event) => { setText(written(numbers)); whole(event.target); }} onBlur={() => setText(null)}
        onChange={(event) => {
          setText(event.target.value);
          const paper = activePaper();
          const pages = readPages(event.target.value, total);
          if (paper && pages) choose(paper, pages.map((number) => paper.sheets[number - 1].id));
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          const paper = activePaper();
          if (!paper) return;
          if (event.key === "Escape") choose(paper, []);
          else if (good) paper.stage?.goTo(numbersOf(paper)[0] - 1);
          else return;
          paper.focus();
        }} />
      <Gap />
      <Tool id="pages.out" keep text={t("table.takeOutShort")} /><Tool id="pages.turnL" /><Tool id="pages.turnR" /><Tool id="pages.copy" /><Tool id="pages.remove" keep text={t("table.removeShort")} /><Tool id="pages.print" />
      <Push /><Tool id="pages.none" />
    </>
  );
}

export function CarryTools() {
  const now = useStore(carrying);
  if (!now) return null;
  const { load, to, hands, paper } = now;
  const name = load.kind === "tab" ? getPaper(load.key)?.view.title ?? "" : t("table.yourFile");
  const place = to === null ? "" : placed(to, paper.sheets.length);
  const say = load.kind === "sheets" ? (to === null ? t("table.carrySheets") : t("table.carryTo", { place })) : to === null ? t("table.carryJoin", { name }) : t("table.joinTo", { name: `${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`, place });
  return <><span className="say" role="status">{say}{hands && ` ${t("table.carryHands")}`}</span><Push /><span className="where"><kbd>Esc</kbd> {t("table.cancel")}</span></>;
}
