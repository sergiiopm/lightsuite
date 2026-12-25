/**
 * Panels, dialogs and the review margin. The shell calls `registerFeatures()` once, gives the
 * host, and mounts one `MarginNotes` per open editor. See docs/doclight/handoff/features.md.
 */
import { registerCommands } from "@/app/commands";
import "@/app/locales/common";
import { findCommands } from "./find/commands";
import type { FindProps } from "./find/FindPanel";
import type { ParagraphDialogProps } from "./format/ParagraphDialog";
import type { StylesProps } from "./format/StylesDialog";
import { formatCommands } from "./format/commands";
import type { ObjectProps } from "./insert/ObjectPanel";
import type { TableProps } from "./insert/TableDialog";
import { insertCommands } from "./insert/commands";
import { mathCommands } from "./math/commands";
import "./messages";
import type { PageProps } from "./page/PageDialog";
import { pageCommands } from "./page/commands";
import { reviewCommands } from "./review/commands";
import { lazyPanel, preload } from "./shared/lazy";
import { toolCommands } from "./tools/commands";

export { MarginNotes } from "./review";
export { createMemoryHost, getFeatureHost, setFeatureHost, type FeatureDocument, type FeatureHost, type SaveProgress } from "./host";
export { currentAuthor, getSettings, subscribeSettings, updateSettings, useSettings, type Settings } from "./settings/store";

let registered = false;
export function registerFeatures(): void {
  if (registered) return;
  registered = true;
  registerCommands([...reviewCommands, ...findCommands, ...insertCommands, ...formatCommands, ...pageCommands, ...mathCommands, ...toolCommands]);
  lazyPanel<FindProps | undefined>("find", "inline", () => import("./find/FindPanel"));
  lazyPanel("link", "inline", () => import("./insert/LinkPanel"));
  lazyPanel("reference", "dialog", () => import("./insert/ReferenceDialog"));
  lazyPanel("caption", "dialog", () => import("./insert/CaptionDialog"));
  lazyPanel("bookmark", "dialog", () => import("./insert/BookmarkDialog"));
  lazyPanel("toc", "dialog", () => import("./insert/TocDialog"));
  lazyPanel("date", "dialog", () => import("./insert/DateDialog"));
  lazyPanel("symbol", "side", () => import("./insert/SymbolPanel"));
  lazyPanel("crop", "inline", () => import("./insert/CropPanel"));
  lazyPanel<ObjectProps | undefined>("object", "side", () => import("./insert/ObjectPanel"));
  lazyPanel<TableProps | undefined>("table", "dialog", () => import("./insert/TableDialog"));
  lazyPanel("font", "dialog", () => import("./format/FontDialog"));
  lazyPanel<ParagraphDialogProps | undefined>("paragraph", "dialog", () => import("./format/ParagraphDialog"));
  lazyPanel<StylesProps | undefined>("styles", "dialog", () => import("./format/StylesDialog"));
  lazyPanel("lists", "dialog", () => import("./format/ListDialog"));
  lazyPanel<PageProps | undefined>("page", "dialog", () => import("./page/PageDialog"));
  lazyPanel("equation", "dialog", () => import("./math/EquationDialog"));
  lazyPanel("merge", "side", () => import("./merge/MergePanel"));
  lazyPanel("templates", "dialog", () => import("./templates/TemplatesDialog"));
  lazyPanel("settings", "dialog", () => import("./settings/SettingsDialog"));
  lazyPanel("wordCount", "dialog", () => import("./tools/WordCountDialog"));
  preload(() => import("./find/FindPanel"), () => import("./review/MarginNotes"), () => import("./insert/LinkPanel"));
}
