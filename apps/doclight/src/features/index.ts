/**
 * Panels, dialogs and the review margin. The shell calls `registerFeatures()` once, gives the
 * host, and mounts one `MarginNotes` per open editor. See docs/doclight/handoff/features.md.
 */
import { registerCommands } from "@/app/commands";
import "@/app/locales/common";
import { findCommands } from "./find/commands";
import type { FindProps } from "./find/FindPanel";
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
  registerCommands([...reviewCommands, ...findCommands]);
  lazyPanel<FindProps | undefined>("find", "inline", () => import("./find/FindPanel"));
  preload(() => import("./find/FindPanel"), () => import("./review/MarginNotes"));
}
