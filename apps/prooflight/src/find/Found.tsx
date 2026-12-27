/** The sentences where the words are, under their headings, level with their marks on the line. */
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatNumber, t } from "@/app/i18n";
import type { Head, Hit, Paper } from "~/app/paper";
import { usePaper } from "~/app/session";
import { headAt } from "~/read/headings";
import { onLine } from "~/read/layout";
import type { Reader } from "~/read/reader";
import { execute, getCommand, isEnabled } from "~/shell/commands";
import { choose, emptySay, MOST, offPicture } from "./finder";

interface Group { head: Head | null; page: number; hits: { hit: Hit; index: number }[] }
const X = 26;

export function Found({ paper, reader }: { paper: Paper; reader: Reader }) {
  const { hits, at, more } = paper.find!;
  const list = useRef<HTMLDivElement>(null);
  const lead = useRef<SVGPathElement>(null);
  const heads = paper.heads();
  const { layout } = reader;
  const groups = useMemo(() => {
    const all: Group[] = [];
    hits.forEach((hit, index) => {
      const head = headAt(heads, hit.at + 0.001);
      const page = Math.floor(hit.at);
      const last = all.at(-1);
      if (last && last.head === head && (head || last.page === page)) last.hits.push({ hit, index });
      else all.push({ head, page, hits: [{ hit, index }] });
    });
    return all;
  }, [hits, heads]);
  const now = hits[at];
  // A thin line goes from the mark to its sentence, wherever the list has been moved.
  const draw = () => {
    const button = list.current?.querySelector<HTMLElement>("[aria-current]");
    const y = now ? Math.round(onLine(layout, now.at)) + 0.5 : 0;
    const to = button ? Math.round(button.offsetTop - list.current!.scrollTop + button.offsetHeight / 2) + 0.5 : 0;
    lead.current?.setAttribute("d", button && to > 8 && to < layout.H - 8 ? `M${X + 1} ${y}H${X + 8}L${X + 20} ${to}H52` : "");
  };
  useLayoutEffect(() => {
    const button = list.current!.querySelector<HTMLElement>("[aria-current]");
    if (button) list.current!.scrollTop = button.offsetTop + button.offsetHeight / 2 - onLine(layout, now.at);
    draw();
  }, [now, layout, groups]);
  return (
    <>
      <svg className="rail" aria-hidden="true"><path className="rail-lead rail-now" ref={lead} /></svg>
      <div className="found" ref={list} onScroll={draw} onKeyDown={(event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        choose(paper, Math.max(0, Math.min(hits.length - 1, at + step)));
        requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("[aria-current]")?.focus({ preventScroll: true }));
      }}>
        {groups.map(({ head, page, hits: own }) => (
          <div key={`${page} ${own[0].index}`} role="group">
            <h4><span>{head?.title ?? t("read.pageOf", { at: page + 1 })}</span><em>{formatNumber(page + 1)}</em></h4>
            {own.map(({ hit, index }) => <Sentence key={index} paper={paper} hit={hit} index={index} now={index === at} />)}
          </div>
        ))}
        {!hits.length && <p>{emptySay(paper)}</p>}
        {recognisable(paper) && <button type="button" onClick={() => execute("scan")}><b>{t("scan.do")}</b></button>}
        {more && <p>{t("find.limit", { count: MOST })}</p>}
      </div>
    </>
  );
}
/** What helps when nothing was found because the page is a picture. */
const recognisable = (paper: Paper) => offPicture(paper) && isEnabled(getCommand("scan")!, paper);
const Sentence = memo(function Sentence({ paper, hit: { found }, index, now }: { paper: Paper; hit: Hit; index: number; now: boolean }) {
  return (
    <button type="button" tabIndex={now ? 0 : -1} aria-current={now || undefined} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(paper, index)}>
      <span><i>{found.before}<b>{found.text}</b>{found.after}</i></span>
    </button>
  );
});

/** In a narrow window there is only room for the present one, over the page. */
export function Ribbon({ paper }: { paper: Paper }) {
  usePaper(({ find }) => [find?.hits, find?.at], [undefined, undefined]);
  const [all, setAll] = useState(false);
  const { hits, at } = paper.find!;
  const hit = hits[at];
  useLayoutEffect(() => {
    const line = document.querySelector(".line");
    line?.toggleAttribute("data-all", all);
    return () => line?.removeAttribute("data-all");
  }, [all, at]);
  return (
    <div className="ribbon">
      {hit ? (
        <>
          <em>{formatNumber(Math.floor(hit.at) + 1)}</em><p>{hit.found.before}<b>{hit.found.text}</b>{hit.found.after}</p>
          <button type="button" className="ui-tool" aria-pressed={all} onMouseDown={(event) => event.preventDefault()} onClick={() => setAll(!all)}><span className="ui-tool-text">{t("find.see", { count: hits.length })}</span></button>
        </>
      ) : (
        <>
          <p>{emptySay(paper)}</p>
          {recognisable(paper) && <button type="button" className="ui-tool" onClick={() => execute("scan")}><span className="ui-tool-text">{t("scan.do")}</span></button>}
        </>
      )}
    </div>
  );
}
