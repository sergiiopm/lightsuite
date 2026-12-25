import type { MouseEvent } from "react";
import { t, useLanguage } from "@/app/i18n";
import { editModeLabel } from "@/editor";
import { setZoom, stepZoom, ZOOM_MAX, ZOOM_MIN } from "@/hooks/actions/view-actions";
import { loadLabel, loadPercent, statItems, statSummary } from "@/hooks/selection-stats";
import { useStore } from "@/hooks/store";
import type { WorkbookSession } from "@/hooks/workbook-session";
import { Menu, MenuItem, MenuSeparator, NumberField } from "@/ui";
import { useController } from "./context";
import { SheetTabs } from "./SheetTabs";

/** The keys stay in the cells. */
const keep = { onMouseDown: (event: MouseEvent) => event.preventDefault() };
const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function Loading({ session }: { session: WorkbookSession }) {
  const load = useStore(session.load);
  const text = loadLabel(load);
  if (!text) return null;
  const percent = load?.error ? null : loadPercent(load);
  return (
    <span className="loading" role="status" data-error={load?.error ? true : undefined}>
      {percent !== null && <i className="progress" aria-hidden="true"><i style={{ transform: `scaleX(${percent / 100})` }} /></i>}
      {text}
    </span>
  );
}

function Mode({ session }: { session: WorkbookSession }) {
  const mode = useStore(session.editMode);
  return <span className="mode" aria-live="polite">{mode === "ready" ? "" : editModeLabel("editing", mode)}</span>;
}

function Figures() {
  const stats = useStore(useController().stats.stats);
  const items = statItems(stats);
  if (!items.length) return null;
  return (
    <button type="button" className="figures" data-tip={t("shell.copyStats")} onClick={() => void navigator.clipboard?.writeText(statSummary(stats)).catch(() => undefined)}>
      {items.map(({ id, label, value }) => <span key={id} data-figure={id}>{label} <b>{value}</b></span>)}
    </button>
  );
}

function Zoom({ session }: { session: WorkbookSession }) {
  const controller = useController();
  const zoom = useStore(session.zoom);
  const percent = Math.round(zoom * 100);
  const label = t("shell.zoomTo");
  return (
    <>
      <button type="button" aria-label={t("shell.zoomOut")} data-tip={t("shell.zoomOut")} disabled={zoom <= ZOOM_MIN} onClick={() => stepZoom(controller, -1)}>−</button>
      <Menu role="dialog" align="end" label={label} className="zoom-menu" trigger={(props) => (
        <button type="button" className="status-zoom" data-tip={label} {...props}>{percent} %</button>
      )}>
        {(close) => (
          <>
            <NumberField label={label} inline value={percent} min={ZOOM_MIN * 100} max={ZOOM_MAX * 100} step={5} precision={0} unit="%" onChange={(value) => setZoom(controller, value / 100)} />
            <MenuSeparator />
            {STEPS.map((step) => <MenuItem key={step} checked={step === zoom} onSelect={() => { close(); setZoom(controller, step); }}>{step * 100} %</MenuItem>)}
          </>
        )}
      </Menu>
      <button type="button" aria-label={t("shell.zoomIn")} data-tip={t("shell.zoomIn")} disabled={zoom >= ZOOM_MAX} onClick={() => stepZoom(controller, 1)}>+</button>
    </>
  );
}

/** Sheets at the left; at the right what is being done, the figures of the selection and the zoom. */
export function BottomBar({ session }: { session: WorkbookSession | null }) {
  useLanguage();
  if (!session) return <footer className="status" />;
  return (
    <footer className="status">
      <SheetTabs session={session} />
      <div {...keep}>
        <Mode session={session} />
        <Loading session={session} />
        <Figures />
        <Zoom session={session} />
      </div>
    </footer>
  );
}
