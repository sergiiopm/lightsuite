/** Which panels are open: one of each kind at most. */
import { activeEditor } from "@/app/session";
import { getPanel, type Panel } from "@/app/panels";
import { createStore } from "@/app/store";

export interface OpenPanel { name: string; props: unknown }
export const openPanels = createStore<Partial<Record<Panel["kind"], OpenPanel>>>({});

export function openPanel(name: string, props?: unknown): void {
  const panel = getPanel(name);
  if (panel) openPanels.set((value) => ({ ...value, [panel.kind]: { name, props } }));
  else if (import.meta.env.DEV) console.warn(`No panel called ${name}`);
}
export function closePanel(kind: Panel["kind"]): void {
  if (!openPanels.get()[kind]) return;
  openPanels.set((value) => ({ ...value, [kind]: undefined }));
  activeEditor()?.view.focus();
}
