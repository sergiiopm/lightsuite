import { formatNumber, t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { sizeOf } from "~/app/lost";
import { isDark, prefs } from "~/app/prefs";
import { jobs, stopJob, type Job } from "~/app/jobs";
import { papers, usePaper } from "~/app/session";
import { usualWidth } from "~/read/layout";
import { execute } from "./commands";
import { shortcutOf } from "./Tool";

export function StatusBar() {
  useLanguage();
  useStore(prefs);
  const saving = useStore(papers, ({ list, active }) => list.find(({ key }) => key === active)?.saving ?? false);
  const active = useStore(papers, (value) => value.active);
  const job = useStore(jobs, (list) => list.find(({ document }) => document === active));
  const { open, at, total, bytes, signed, locked, percent } = usePaper((paper) => {
    const { doc, view } = paper;
    const [first] = doc.sources;
    return {
      open: true, at: paper.now + 1, total: paper.sheets.length,
      // What it weighs is only known for what is on the disk.
      bytes: view.dirty ? 0 : paper.bytes,
      signed: first.signatures === 0 ? null : !view.dirty ? "read.signed" as const : doc.moved ? "read.signedLost" as const : "read.signedBefore" as const,
      locked: doc.locked,
      percent: Math.round(((paper.stage?.width ?? 0) / usualWidth(paper.sheets) / (96 / 72)) * 100),
    };
  }, { open: false, at: 0, total: 0, bytes: 0, signed: null, locked: false, percent: 100 });
  const tool = (id: string, text: string, name?: string) => (
    <button type="button" className={name ? undefined : "status-zoom"} aria-label={name} data-tip={name ?? t("read.zoomFit")} data-key={shortcutOf(id)} onClick={() => execute(id)}>{text}</button>
  );
  return (
    <footer className="status">
      <div>
        {open && <button type="button" data-tip={t("read.goTo")} data-key={shortcutOf("page.go")} onMouseDown={(event) => event.preventDefault()} onClick={() => execute("page.go")}>{t("app.page", { at, total })}</button>}
        {bytes > 0 && <span>{sizeOf(bytes)}</span>}
        {signed && <span>{t(signed)}</span>}
        {locked && <span>{t("read.locked")}</span>}
        {/* Heard once and not at every page. The pages are only for the eyes. */}
        <span role="status" className={job && !saving ? "unseen" : undefined}>{saving ? t("app.saving") : job ? (job.stopping ? t("app.jobStopping") : t(job.what)) : ""}</span>
        {job && !saving && <JobLine job={job} />}
      </div>
      <div onMouseDown={(event) => event.preventDefault()}>
        <button type="button" onClick={() => execute("view.theme")}>{t(isDark() ? "app.light" : "app.dark")}</button>
        {open && <>{tool("view.zoomOut", "−", t("read.zoomOut"))}{tool("view.zoomFit", `${formatNumber(percent)} %`)}{tool("view.zoomIn", "+", t("read.zoomIn"))}</>}
      </div>
    </footer>
  );
}
/** What the paper is doing, with room from the start for its longest page, so that its button does not move. */
function JobLine({ job }: { job: Job }) {
  const say = (at: number) => t("app.jobAt", { what: t(job.what), at, total: job.total });
  return (
    <>
      <span className="job" aria-hidden="true" data-room={say(job.total)}>{job.stopping ? t("app.jobStopping") : job.total ? say(Math.min(job.done + 1, job.total)) : t(job.what)}</span>
      <button type="button" disabled={job.stopping} onMouseDown={(event) => event.preventDefault()} onClick={() => stopJob(job)}>{t("app.jobStop")}</button>
    </>
  );
}
