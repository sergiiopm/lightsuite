import { t, type Messages } from "@/app/i18n";
import type { ChartSpec, ChartType } from "@/engine/contract";
import type { ChartData } from "@/charts/data";
import { paletteColor } from "@/charts/theme";

export type ChartGrouping = ChartSpec["grouping"];

/** One entry of the chart type gallery. */
export interface ChartVariant {
  readonly id: string;
  readonly label: string;
  readonly type: ChartType;
  readonly grouping: ChartGrouping;
}

const variant = (id: string, text: keyof Messages["chart"], type: ChartType, grouping: ChartGrouping): ChartVariant => ({
  id,
  type,
  grouping,
  get label() {
    return t(`chart.${text}`);
  },
});

export const CHART_VARIANTS: ReadonlyArray<ChartVariant> = [
  variant("column", "column", "column", "clustered"),
  variant("column-stacked", "columnStacked", "column", "stacked"),
  variant("column-percent", "columnPercent", "column", "percentStacked"),
  variant("bar", "bar", "bar", "clustered"),
  variant("bar-stacked", "barStacked", "bar", "stacked"),
  variant("bar-percent", "barPercent", "bar", "percentStacked"),
  variant("line", "line", "line", "standard"),
  variant("line-stacked", "lineStacked", "line", "stacked"),
  variant("area", "area", "area", "standard"),
  variant("area-stacked", "areaStacked", "area", "stacked"),
  variant("pie", "pie", "pie", "standard"),
  variant("doughnut", "doughnut", "doughnut", "standard"),
  variant("scatter", "scatter", "scatter", "standard"),
];

/** Gallery entry matching a chart's type and grouping (falls back to the first of that type). */
export function variantOf(type: ChartType, grouping: ChartGrouping): ChartVariant {
  return (
    CHART_VARIANTS.find((v) => v.type === type && v.grouping === grouping) ??
    CHART_VARIANTS.find((v) => v.type === type) ??
    CHART_VARIANTS[0]
  );
}

export function isPieLike(type: ChartType): boolean {
  return type === "pie" || type === "doughnut";
}

/** Small fixed data set for gallery thumbnails when there is no data yet. */
export const SAMPLE_DATA: ChartData = {
  categories: ["1", "2", "3", "4"],
  series: [
    { name: "A", values: [4, 6, 3, 7], xValues: [1, 2, 3, 4], color: paletteColor(0), type: "column" },
    { name: "B", values: [3, 4, 5, 4], xValues: [1.5, 2.5, 3.2, 4.4], color: paletteColor(1), type: "column" },
  ],
};

/** Re-types resolved data for a preview of another chart type (thumbnails). */
export function retypeData(data: ChartData, type: ChartType): ChartData {
  return { categories: data.categories, series: data.series.map((s) => ({ ...s, type })) };
}
