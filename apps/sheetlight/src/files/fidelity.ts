import { t } from "@/app/i18n";
import type { FidelityFeature, FidelityWarning } from "@/engine/contract";

// Wording for the fidelity banner shown after opening a file
// (`DocumentInfo.warnings`) and after saving (`SaveResult.lost`).

export function featureLabel(feature: FidelityFeature, count = 1): string {
  return t(`msg.${feature}`, { count });
}

/** "3 gráficos", "1 comentario", "macros". */
export function describeWarning(warning: FidelityWarning): string {
  const label = featureLabel(warning.feature, warning.count);
  return warning.feature === "macros" ? label : `${warning.count} ${label}`;
}

export interface FidelitySummary {
  /** Kept unchanged on save. */
  readonly preserved: ReadonlyArray<string>;
  /** Understood and editable in Sheetlight. */
  readonly editable: ReadonlyArray<string>;
  /** Dropped when saving as .xlsx. */
  readonly lost: ReadonlyArray<string>;
  /** Banner text, or null when nothing will be lost and every result is right. */
  readonly message: string | null;
}

export function joinList(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${t("msg.and")} ${items[items.length - 1]}`;
}

export function summarizeFidelity(warnings: ReadonlyArray<FidelityWarning>): FidelitySummary {
  const pick = (onSave: FidelityWarning["onSave"]) =>
    warnings.filter((w) => w.onSave === onSave && w.count > 0 && w.feature !== "formulas" && w.feature !== "formatting").map(describeWarning);
  const lost = pick("lost");
  const formulas = warnings.find((w) => w.feature === "formulas" && w.onSave !== "lost")?.count ?? 0;
  const unread = warnings.find((w) => w.feature === "formulas" && w.onSave === "lost")?.count ?? 0;
  const messages: string[] = [];
  if (lost.length > 0) {
    messages.push(t("msg.willLose", { list: joinList(lost) }));
  }
  if (formulas > 0) {
    messages.push(t("msg.formulasDiffer", { count: formulas }));
  }
  if (warnings.some((w) => w.feature === "formatting")) {
    messages.push(t("msg.xlsFormats"));
  }
  if (unread > 0) {
    messages.push(t("msg.formulasFixed", { count: unread }));
  }
  return {
    preserved: pick("preserved"),
    editable: pick("editable"),
    lost,
    message: messages.length === 0 ? null : messages.join(" "),
  };
}

/** Message after a save that dropped features (`SaveResult.lost`). */
export function lostOnSaveMessage(lost: ReadonlyArray<FidelityFeature>): string | null {
  if (lost.length === 0) return null;
  const labels = lost.map((f) => featureLabel(f, 2));
  return t("msg.savedWithout", { list: joinList(labels) });
}
