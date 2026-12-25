import { useEffect, useMemo, useState } from "react";
import type { ChartSeries, ChartSpec, ChartType, RangeValues, SheetMeta, WorkbookEngine } from "@/engine/contract";
import type { CellRange, DocumentId, SheetId } from "@/engine/types";
import { t } from "@/app/i18n";
import { Dialog, IconButton, Select, TextField } from "@/ui";
import { OkCancel, Radios } from "@/shell/dialogs/parts";
import { ChartPreview } from "@/charts/ChartPreview";
import { resolveChartData, type ChartData, type ChartLook } from "@/charts/data";
import { inferSeries, type SeriesOrientation } from "@/charts/infer";
import { formatRef, resolveRef } from "@/charts/refs";
import { normalizeColor, paletteColor } from "@/charts/theme";
import { CHART_VARIANTS, SAMPLE_DATA, isPieLike, retypeData, variantOf, type ChartVariant } from "@/charts/variants";

/** What the dialog produces; the layer adds sheet/anchor (insert) or id/anchor (edit). */
export type ChartDraftFields = Omit<ChartSpec, "id" | "fromFile" | "anchor" | "sheet">;

export interface ChartDialogInsert {
  readonly mode: "insert";
  /** Source block (already expanded to the current region / trimmed). */
  readonly range: CellRange;
}

export interface ChartDialogEdit {
  readonly mode: "edit";
  readonly chart: ChartSpec;
}

export interface ChartDialogProps {
  readonly engine: WorkbookEngine;
  readonly doc: DocumentId;
  readonly sheet: SheetId;
  readonly sheets: ReadonlyArray<SheetMeta>;
  readonly request: ChartDialogInsert | ChartDialogEdit;
  readonly onCancel: () => void;
  /** `dataSheet`/`dataRange`: where the series data lives (insert mode, to place the chart next to it). */
  readonly onSubmit: (fields: ChartDraftFields, source: { sheet: SheetId; range: CellRange } | null) => void;
}

const LEGENDS = { none: "chart.legendNone", right: "chart.legendRight", bottom: "chart.legendBottom", top: "chart.legendTop", left: "chart.legendLeft" } as const;
const COMBOS = { "": "chart.sameType", column: "chart.comboColumn", line: "chart.comboLine", area: "chart.comboArea" } as const;

interface FormState {
  variant: ChartVariant;
  title: string;
  legend: ChartSpec["legend"];
  xAxisTitle: string;
  yAxisTitle: string;
  series: ChartSeries[];
}

function sheetNameOf(sheets: ReadonlyArray<SheetMeta>, id: SheetId): string {
  return sheets.find((s) => s.id === id)?.name ?? "Hoja1";
}

function defaultTitle(series: ReadonlyArray<ChartSeries>): string {
  return series.length === 1 ? "" : t("chart.title");
}

export function ChartDialog({ engine, doc, sheet, sheets, request, onCancel, onSubmit }: ChartDialogProps) {
  const isInsert = request.mode === "insert";
  const sheetName = sheetNameOf(sheets, sheet);

  const [form, setForm] = useState<FormState>(() => {
    if (request.mode === "edit") {
      const c = request.chart;
      return {
        variant: variantOf(c.type, c.grouping),
        title: c.title ?? "",
        legend: c.legend,
        xAxisTitle: c.xAxisTitle ?? "",
        yAxisTitle: c.yAxisTitle ?? "",
        series: c.series.map((s) => ({ ...s })),
      };
    }
    return { variant: CHART_VARIANTS[0], title: "", legend: "bottom", xAxisTitle: "", yAxisTitle: "", series: [] };
  });
  const [rangeText, setRangeText] = useState(() => (request.mode === "insert" ? formatRef(sheetName, request.range) : ""));
  const [orientation, setOrientation] = useState<SeriesOrientation | null>(null);
  const [source, setSource] = useState<{ sheet: SheetId; range: CellRange; values: RangeValues } | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [data, setData] = useState<ChartData | null>(null);
  const [titleTouched, setTitleTouched] = useState(!isInsert);

  // Insert mode: read the source block whenever the range text changes.
  useEffect(() => {
    if (!isInsert) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const areas = resolveRef(rangeText, sheets, sheet);
      if (!areas || areas.length !== 1) {
        setRangeError(t("chart.rangeError"));
        setSource(null);
        return;
      }
      const area = areas[0];
      try {
        const values = await engine.getRangeValues(doc, area.sheet, area.range);
        if (cancelled) return;
        setRangeError(null);
        setSource({ sheet: area.sheet, range: area.range, values });
      } catch {
        if (!cancelled) setRangeError(t("chart.rangeUnread"));
      }
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isInsert, rangeText, sheets, sheet, engine, doc]);

  // Insert mode: infer series from the block (again when orientation or scatter-ness changes).
  const isScatter = form.variant.type === "scatter";
  useEffect(() => {
    if (!isInsert || !source) return;
    const inferred = inferSeries(source.values, sheetNameOf(sheets, source.sheet), {
      orientation: orientation ?? undefined,
      chartType: isScatter ? "scatter" : undefined,
    });
    setForm((f) => ({
      ...f,
      series: inferred.series,
      title: titleTouched ? f.title : defaultTitle(inferred.series),
      legend: inferred.series.length > 1 || isPieLike(f.variant.type) ? "bottom" : "none",
    }));
    if (orientation === null) setOrientation(inferred.orientation);
    // titleTouched is read, not tracked: typing a title must not re-infer the series.
  }, [isInsert, source, orientation, isScatter, sheets]);

  const draft = useMemo(
    () => ({ sheet, type: form.variant.type, series: form.series }),
    [sheet, form.variant.type, form.series],
  );

  // Resolve preview data (debounced).
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (draft.series.length === 0) {
        setData(null);
        return;
      }
      try {
        const resolved = await resolveChartData(engine, doc, draft, sheets);
        if (!cancelled) setData(resolved);
      } catch {
        if (!cancelled) setData(null);
      }
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [draft, engine, doc, sheets]);

  const look: ChartLook = useMemo(
    () => ({
      type: form.variant.type,
      grouping: form.variant.grouping,
      title: form.title.trim() ? form.title : null,
      legend: form.legend,
      xAxisTitle: form.xAxisTitle.trim() ? form.xAxisTitle : null,
      yAxisTitle: form.yAxisTitle.trim() ? form.yAxisTitle : null,
    }),
    [form],
  );

  // With a single series and no explicit title, Excel shows the series name.
  const previewLook = useMemo(
    () => (look.title === null && !titleTouched && data?.series.length === 1 ? { ...look, title: data.series[0].name } : look),
    [look, data, titleTouched],
  );

  const pie = isPieLike(form.variant.type);
  const canCombo = form.variant.type === "column" || form.variant.type === "line" || form.variant.type === "area";
  const canSubmit = form.series.length > 0 && !rangeError;

  const updateSeries = (index: number, patch: Partial<ChartSeries>) =>
    setForm((f) => ({ ...f, series: f.series.map((s, i) => (i === index ? { ...s, ...patch } : s)) }));

  const submit = () => {
    if (!canSubmit) return;
    const title = form.title.trim() ? form.title : !titleTouched && data?.series.length === 1 ? data.series[0].name : null;
    onSubmit(
      {
        type: form.variant.type,
        grouping: form.variant.grouping,
        title,
        legend: form.legend,
        xAxisTitle: pie ? null : form.xAxisTitle.trim() || null,
        yAxisTitle: pie ? null : form.yAxisTitle.trim() || null,
        series: form.series.map((s) => ({
          ...s,
          color: pie ? null : normalizeColor(s.color),
          chartType: canCombo && s.chartType && s.chartType !== form.variant.type ? s.chartType : null,
        })),
      },
      source ? { sheet: source.sheet, range: source.range } : null,
    );
  };

  const thumbData = data ?? SAMPLE_DATA;
  const pick = (variant: ChartVariant) => setForm((f) => ({ ...f, variant, legend: isPieLike(variant.type) && f.legend === "none" ? "bottom" : f.legend }));

  return (
    <div data-chart-ui="">
      <Dialog title={t(isInsert ? "chart.create" : "chart.edit")} width={860} onClose={onCancel} onSubmit={submit}
        footer={<OkCancel onClose={onCancel} ok={isInsert ? t("chart.createButton") : undefined} disabled={!canSubmit} />}>
        <div role="radiogroup" aria-label={t("chart.type")} className="chart-types" onKeyDown={(event) => {
          const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[event.key];
          if (!step) return;
          event.preventDefault();
          const at = (CHART_VARIANTS.findIndex(({ id }) => id === form.variant.id) + step + CHART_VARIANTS.length) % CHART_VARIANTS.length;
          pick(CHART_VARIANTS[at]);
          event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[at].focus();
        }}>
          {CHART_VARIANTS.map((variant) => {
            const active = variant.id === form.variant.id;
            return (
              <button key={variant.id} type="button" role="radio" aria-checked={active} tabIndex={active ? 0 : -1} data-autofocus={active ? "" : undefined} onClick={() => pick(variant)}>
                <ChartPreview look={{ type: variant.type, grouping: variant.grouping, title: null, legend: "none", xAxisTitle: null, yAxisTitle: null }}
                  data={retypeData(thumbData, variant.type)} width={92} height={56} compact />
                <span>{variant.label}</span>
              </button>
            );
          })}
        </div>
        <div className="chart-page">
          <div className="stack">
            <ChartPreview look={previewLook} data={data} width={438} height={270} className="chart-preview" />
            {form.series.length === 0 && <p className="ui-note">{t("chart.noSeries")}</p>}
          </div>
          <div className="stack">
            {isInsert && (
              <>
                <TextField label={t("chart.range")} value={rangeText} onChange={setRangeText} error={rangeError} />
                <div className="series-in">
                  <span className="field-name">{t("chart.seriesIn")}</span>
                  <Radios<SeriesOrientation> inline label={t("chart.seriesIn")} value={orientation ?? "cols"} onChange={setOrientation} options={[{ value: "cols", label: t("chart.columns") }, { value: "rows", label: t("chart.rows") }]} />
                </div>
              </>
            )}
            <div className="pair">
              <TextField label={t("chart.title")} value={form.title} placeholder={data?.series.length === 1 ? data.series[0].name : t("chart.untitled")} onChange={(title) => {
                setTitleTouched(true);
                setForm((f) => ({ ...f, title }));
              }} />
              <Select label={t("chart.legend")} value={form.legend} options={(Object.keys(LEGENDS) as (keyof typeof LEGENDS)[]).map((value) => ({ value, label: t(LEGENDS[value]) }))}
                onChange={(legend) => setForm((f) => ({ ...f, legend }))} />
              {!pie && (
                <>
                  <TextField label={t(isScatter ? "chart.xTitle" : "chart.categoryTitle")} value={form.xAxisTitle} onChange={(xAxisTitle) => setForm((f) => ({ ...f, xAxisTitle }))} />
                  <TextField label={t(isScatter ? "chart.yTitle" : "chart.valueTitle")} value={form.yAxisTitle} onChange={(yAxisTitle) => setForm((f) => ({ ...f, yAxisTitle }))} />
                </>
              )}
            </div>
            {form.series.length > 0 && (
              <div className="ui-field">
                <span className="field-name">{t("chart.series")}</span>
                <ul className="series">
                  {form.series.map((series, index) => {
                    const n = index + 1;
                    const name = data?.series[index]?.name ?? series.name ?? t("chart.seriesName", { n });
                    return (
                      <li key={index} title={series.valuesRef}>
                        {!pie && (
                          <input type="color" className="color-sample" aria-label={t("chart.colorOf", { name })} value={(normalizeColor(series.color) ?? paletteColor(index)).toLowerCase()}
                            onChange={(event) => updateSeries(index, { color: event.target.value.toUpperCase() })} />
                        )}
                        <TextField aria-label={t("chart.seriesNameOf", { n })} value={series.nameRef ? name : (series.name ?? "")} placeholder={t("chart.seriesName", { n })}
                          onChange={(text) => updateSeries(index, { nameRef: null, name: text || null })} />
                        {canCombo && form.series.length > 1 && (
                          <Select aria-label={t("chart.seriesTypeOf", { n })} value={(series.chartType && series.chartType !== form.variant.type ? series.chartType : "") as keyof typeof COMBOS}
                            options={(Object.keys(COMBOS) as (keyof typeof COMBOS)[]).map((value) => ({ value, label: t(COMBOS[value]) }))}
                            onChange={(type) => updateSeries(index, { chartType: (type || null) as ChartType | null })} />
                        )}
                        {!pie && series.color && <IconButton icon="undo" label={t("chart.autoColor")} onClick={() => updateSeries(index, { color: null })} />}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </div>
      </Dialog>
    </div>
  );
}
