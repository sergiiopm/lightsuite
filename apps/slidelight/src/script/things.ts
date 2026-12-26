import { t } from "@/app/i18n";
import type { GlyphName } from "~/shell/icons";

/** What is named of a slide without being text. */
export const THINGS: Record<string, { icon: GlyphName; name: () => string }> = {
  pic: { icon: "image", name: () => t("script.picture") }, chart: { icon: "bars", name: () => t("script.chart") }, table: { icon: "table", name: () => t("script.table") },
  grpSp: { icon: "dup", name: () => t("script.group") }, sp: { icon: "shape", name: () => t("script.shape") }, cxnSp: { icon: "shape", name: () => t("script.shape") },
  other: { icon: "shape", name: () => t("script.object") },
};
