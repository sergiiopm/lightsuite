import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/app/i18n";
import type { PageSetup } from "@/engine/contract";
import type { CellRange } from "@/engine/types";
import { getFileName } from "@/files/path";
import { sessionFileName } from "@/hooks/workbook-session";
import { isTauri } from "@/lib/is-tauri";
import { useController } from "@/shell/context";
import { Button, Checkbox, Dialog, IconButton, NumberField, Select } from "@/ui";
import { MAX_PAGES, PrintJob, type Layout, type PrintChanges, type PrintWhat } from "./job";
import { output, pickPdfPath } from "./output";
import { paperName, paperOf, paperSize, USUAL_PAPERS } from "./paper";
import "./print.css";
import "./texts";

const inches = (side: number, top: number, header: number) => ({ left: side, right: side, top, bottom: top, header, footer: header });
/** Those of Excel. */
const MARGINS = { normal: inches(0.7, 0.75, 0.3), wide: inches(1, 1, 0.5), narrow: inches(0.25, 0.75, 0.3) } as const;
type Margins = keyof typeof MARGINS;

const FITS = { real: null, fitWidth: [1, 0], fitPage: [1, 1] } as const;
type Size = keyof typeof FITS | "percent" | "fitFile";

const marginsOf = ({ margins }: PageSetup): Margins | "ofFile" =>
  (Object.keys(MARGINS) as Margins[]).find((name) => (["left", "right", "top", "bottom"] as const).every((side) => Math.abs(MARGINS[name][side] - margins[side]) < 0.01)) ?? "ofFile";

function sizeOf({ fit, scale }: PageSetup): Size {
  if (!fit) return scale === 100 ? "real" : "percent";
  return fit[0] === 1 && fit[1] === 0 ? "fitWidth" : fit[0] === 1 && fit[1] === 1 ? "fitPage" : "fitFile";
}

/** What is chosen is for this print: the file keeps its own setup. */
export function PrintDialog({ onClose }: { onClose(): void }) {
  const controller = useController();
  const session = controller.session!;
  const job = useMemo(() => new PrintJob(session.engine, session.doc, session.info.sheets, session.info.path, sessionFileName(session.meta.get())), [session]);
  const selection = useMemo<ReadonlyArray<CellRange>>(() => session.selection.get().ranges, [session]);
  const canSelect = selection.length > 1 || selection.some((range) => range.r0 !== range.r1 || range.c0 !== range.c1);
  const [what, setWhat] = useState<PrintWhat>("sheet");
  const [changes, setChanges] = useState<PrintChanges>({});
  const [setups, setSetups] = useState<ReadonlyArray<PageSetup>>([]);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [at, setAt] = useState(0);
  const [drawing, setDrawing] = useState("");
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => {
    work.current?.abort();
    job.dispose();
  }, [job]);

  const fail = (reason: unknown) => setError(t("print.failed", { reason: reason instanceof Error ? reason.message : String(reason) }));

  useEffect(() => {
    let isOld = false;
    const ids = what === "workbook" ? session.info.sheets.filter((sheet) => !sheet.hidden).map((sheet) => sheet.id) : [session.activeSheet];
    void Promise.all(ids.map((id) => job.sheet(id))).then(async (sheets) => {
      const next = await job.layout(what, session.activeSheet, selection, changes);
      if (isOld) return;
      setSetups(sheets.map((sheet) => sheet.setup));
      setLayout(next);
      setAt((now) => Math.min(now, Math.max(0, next.pages.length - 1)));
    }).catch((reason) => { if (!isOld) fail(reason); });
    return () => { isOld = true; };
  }, [job, session, selection, what, changes]);

  const page = layout?.pages[at];
  useEffect(() => {
    if (!layout) return;
    if (!page) return setDrawing("");
    let isOld = false;
    void job.draw(page, layout.count).then((svg) => { if (!isOld) setDrawing(`<style>${job.fonts.css()}</style>${svg}`); }, (reason) => { if (!isOld) fail(reason); });
    return () => { isOld = true; };
  }, [job, layout, page]);

  /** What the sheets that are printed have in common, or null. */
  const common = <T,>(read: (setup: PageSetup) => T): T | null => {
    const values = setups.map((setup) => read({ ...setup, ...changes }));
    return values.length > 0 && values.every((value) => value === values[0]) ? values[0] : null;
  };
  const change = (next: PrintChanges) => setChanges((now) => ({ ...now, ...next }));
  const size = common(sizeOf);
  const margins = common(marginsOf);
  const paper = common(paperOf);
  const isTooLong = Boolean(layout && layout.count > MAX_PAGES);
  const canPrint = Boolean(layout?.pages.length) && !isTooLong && done === null;

  const run = async (toPdf: boolean) => {
    if (!canPrint || !layout) return;
    setError(null);
    const pdf = toPdf ? await pickPdfPath(job) : undefined;
    if (pdf === null) return;
    const abort = new AbortController();
    work.current = abort;
    setDone(0);
    try {
      await output(job, layout, { pdf, signal: abort.signal, onPage: setDone });
      if (abort.signal.aborted) return;
      onClose();
      if (pdf) controller.notify(t("print.saved", { name: getFileName(pdf) }));
    } catch (reason) {
      fail(reason);
      setDone(null);
    }
  };

  const count = layout?.count ?? 0;
  const move = (step: number) => setAt((now) => Math.max(0, Math.min((layout?.pages.length ?? 1) - 1, now + step)));
  const [width, height] = page ? paperSize(page.setup) : [210, 297];
  const option = <T extends string>(value: T, label: string) => ({ value, label });
  return (
    <Dialog title={t("print.title")} width={680} onClose={onClose} onSubmit={() => void run(false)} footer={(
      <>
        {done !== null && <span className="print-progress" role="status">{t("print.preparing", { page: done, pages: count })}</span>}
        {isTauri() && <Button disabled={!canPrint} onClick={() => void run(true)}>{t("print.pdf")}</Button>}
        <Button type="submit" variant="primary" disabled={!canPrint}>{t("print.print")}</Button>
      </>
    )}>
      <div className="print-body">
        <div className="print-look" role="group" aria-label={t("print.preview")} onKeyDown={(event) => {
          const step = ({ PageDown: 1, PageUp: -1, ArrowRight: 1, ArrowLeft: -1 } as Record<string, number>)[event.key];
          if (!step) return;
          event.preventDefault();
          move(step);
        }}>
          <div className="print-paper">
            {layout && !page
              ? <p>{t("print.nothing")}</p>
              : <div role="img" aria-label={t("print.page", { page: at + 1, pages: count })} style={{ aspectRatio: `${width} / ${height}` }} data-wide={width > height || undefined} dangerouslySetInnerHTML={{ __html: drawing }} />}
          </div>
          <div className="print-pages">
            <IconButton label={t("print.before")} disabled={at === 0} onClick={() => move(-1)}><i className="print-arrow" data-back="" /></IconButton>
            <span aria-live="polite">{page ? t("print.page", { page: at + 1, pages: count }) : ""}</span>
            <IconButton label={t("print.after")} disabled={!layout || at >= layout.pages.length - 1} onClick={() => move(1)}><i className="print-arrow" /></IconButton>
          </div>
        </div>
        <div className="stack">
          <Select<PrintWhat> label={t("print.what")} value={what} onChange={(next) => { setWhat(next); setAt(0); }} options={[
            option("sheet", t("print.sheet")), option("workbook", t("print.workbook")), { value: "selection", label: t("print.selection"), disabled: !canSelect },
          ]} />
          <div className="pair">
            <Select label={t("print.orientation")} value={common((setup) => (setup.landscape ? "landscape" : "portrait"))} onChange={(next) => change({ landscape: next === "landscape" })}
              options={[option("portrait", t("print.portrait")), option("landscape", t("print.landscape"))]} />
            <Select label={t("print.margins")} value={margins} onChange={(next) => change({ margins: next === "ofFile" ? undefined : MARGINS[next] })}
              options={[...(Object.keys(MARGINS) as Margins[]).map((name) => option<Margins | "ofFile">(name, t(`print.${name}`))), ...(margins === "ofFile" ? [option<Margins | "ofFile">("ofFile", t("print.ofFile"))] : [])]} />
          </div>
          <Select label={t("print.paper")} value={paper === null ? null : String(paper)} onChange={(next) => change({ paper: Number(next) })}
            options={[...new Set([...USUAL_PAPERS, ...(paper === null ? [] : [paper])])].map((number) => option(String(number), paperName(number)))} />
          <Select<Size> label={t("print.size")} value={size} onChange={(next) => {
            if (next === "percent") change({ fit: null, scale: page?.percent === 100 ? 90 : page?.percent ?? 90 });
            else if (next !== "fitFile") change({ fit: FITS[next], scale: 100 });
          }} options={[option<Size>("real", t("print.real")), option<Size>("fitWidth", t("print.fitWidth")), option<Size>("fitPage", t("print.fitPage")), option<Size>("percent", t("print.percent")),
            ...(size === "fitFile" ? [option<Size>("fitFile", t("print.fitFile"))] : [])]} />
          {size === "percent" && <NumberField label={t("print.scale")} value={common((setup) => setup.scale)} min={10} max={400} step={5} precision={0} unit="%" onChange={(scale) => change({ scale })} />}
          <Checkbox checked={common((setup) => setup.gridLines) ?? "mixed"} onChange={(gridLines) => change({ gridLines })}>{t("print.gridLines")}</Checkbox>
          <Checkbox checked={common((setup) => setup.headings) ?? "mixed"} onChange={(headings) => change({ headings })}>{t("print.headings")}</Checkbox>
          <p className="ui-note">{t("print.leftOut")}</p>
          {isTooLong && <p className="ui-note" data-error="">{t("print.tooMany", { pages: count, max: MAX_PAGES })}</p>}
          {error && <p className="ui-note" data-error="" role="alert">{error}</p>}
        </div>
      </div>
    </Dialog>
  );
}
