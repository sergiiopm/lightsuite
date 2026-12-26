import { useState } from "react";
import { t } from "@/app/i18n";
import { CHART_VARIANTS, variantOf, type ChartVariant } from "@/charts/variants";
import type { ChartSpec } from "@/engine/contract";
import { MenuItem, MenuSeparator, Popover } from "@/ui";

interface ChartContextMenuProps {
  readonly chart: ChartSpec;
  readonly x: number;
  readonly y: number;
  readonly readOnly: boolean;
  onEdit(): void;
  onChangeType(variant: ChartVariant): void;
  onCopyImage(): void;
  onDelete(): void;
  onClose(): void;
}

/** Right button on a chart. */
export function ChartContextMenu({ chart, x, y, readOnly, onEdit, onChangeType, onCopyImage, onDelete, onClose }: ChartContextMenuProps) {
  const [types, setTypes] = useState(false);
  const current = variantOf(chart.type, chart.grouping).id;
  return (
    <div data-chart-ui="">
      <Popover open onClose={onClose} anchor={{ x, y }} role="menu" autoFocus label={t("chart.chart")}>
        {types ? (
          <>
            <MenuItem keepOpen onSelect={() => setTypes(false)}>{t("shell.back")}</MenuItem>
            <MenuSeparator />
            {CHART_VARIANTS.map((variant) => <MenuItem key={variant.id} checked={variant.id === current} onSelect={() => onChangeType(variant)}>{variant.label}</MenuItem>)}
          </>
        ) : (
          <>
            <MenuItem icon="pencil" disabled={readOnly} onSelect={onEdit}>{t("cmd.chart.edit")}</MenuItem>
            <MenuItem icon="chart" disabled={readOnly} keepOpen onSelect={() => setTypes(true)}>{t("shell.changeType")}</MenuItem>
            <MenuItem icon="copy" onSelect={onCopyImage}>{t("shell.copyImage")}</MenuItem>
            <MenuSeparator />
            <MenuItem icon="trash" disabled={readOnly} onSelect={onDelete}>{t("shell.delete")}</MenuItem>
          </>
        )}
      </Popover>
    </div>
  );
}
