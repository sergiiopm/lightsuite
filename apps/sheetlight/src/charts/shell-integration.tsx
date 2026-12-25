import { t } from "@/app/i18n";
import { useMemo, useRef } from "react";
import type { WorkbookEngine } from "@/engine/contract";
import type { AppController } from "@/hooks/app-controller";
import type { ChartLayerProps as ShellChartLayerProps, SelectedChart, ShellApply } from "@/hooks/chart-integration";
import { ChartLayer } from "@/charts/ChartLayer";
import { requestChartInsert } from "@/charts/commands";

/**
 * Engine view for the chart layer whose `apply` goes through the shell, so
 * chart edits update dirty / undo state like any other edit. The shell
 * reports apply errors itself; a null result means it failed.
 */
function shellEngine(engine: WorkbookEngine, apply: ShellApply): WorkbookEngine {
  return new Proxy(engine, {
    get(target, prop, receiver) {
      if (prop === "apply") {
        return async (_doc: unknown, ops: Parameters<WorkbookEngine["apply"]>[1]) => {
          const result = (await apply(ops)) as Awaited<ReturnType<WorkbookEngine["apply"]>> | null;
          if (!result) throw new Error(t("chart.changeFailed"));
          return result;
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

interface Sinks { onError(message: string): void; onSelect(chart: SelectedChart | null): void }

function ShellChartLayer({ engine, doc, sheet, grid, apply, ...sinks }: ShellChartLayerProps & Sinks) {
  // The shell passes a fresh `apply` each render; keep the engine view stable
  // so the layer does not rebuild its controller.
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const proxied = useMemo(() => shellEngine(engine, (ops) => applyRef.current(ops)), [engine]);
  return <ChartLayer engine={proxied} doc={doc} sheet={sheet} grid={grid} {...sinks} />;
}

/** Plugs charts into the shell: overlay layer and "Insertar > Gráfico". */
export function installCharts(controller: AppController): void {
  const sinks: Sinks = {
    onError: (message) => controller.notify(message, "error"),
    onSelect: (chart) => controller.charts.selected.set(chart),
  };
  controller.charts.setLayer((props) => <ShellChartLayer {...props} {...sinks} />);
  controller.charts.setInsertHandler(({ doc, sheet, selection }) => {
    if (!requestChartInsert({ doc, sheet, ranges: selection.ranges, active: selection.active })) {
      controller.notify(t("chart.notHere"), "info");
    }
  });
}
