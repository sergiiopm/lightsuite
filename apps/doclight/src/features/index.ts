/**
 * Panels, dialogs and the review margin. The shell calls `registerFeatures()` once, gives the
 * host, and mounts one `MarginNotes` per open editor. See docs/doclight/handoff/features.md.
 */
import { registerCommands } from "@/app/commands";
import "@/app/locales/common";
import { findCommands } from "./find/commands";
import type { FindProps } from "./find/FindPanel";
import type { ObjectProps } from "./insert/ObjectPanel";
import type { TableProps } from "./insert/TableDialog";
import { insertCommands } from "./insert/commands";
import "./messages";
import { reviewCommands } from "./review/commands";
import { lazyPanel, preload } from "./shared/lazy";

export { MarginNotes } from "./review";
export { createMemoryHost, getFeatureHost, setFeatureHost, type FeatureDocument, type FeatureHost, type SaveProgress } from "./host";
export { currentAuthor, getSettings, subscribeSettings, updateSettings, useSettings, type Settings } from "./settings/store";

let registered = false;
export function registerFeatures(): void {
  if (registered) return;
  registered = true;
  registerCommands([...reviewCommands, ...findCommands, ...insertCommands]);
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
  preload(() => import("./find/FindPanel"), () => import("./review/MarginNotes"), () => import("./insert/LinkPanel"));
}
