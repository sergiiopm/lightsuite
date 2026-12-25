/** Dialogs and panels by name, so features can add theirs without touching the shell. */
import type { ComponentType } from "react";
import type { Editor } from "@tiptap/react";

export interface PanelProps<T = unknown> {
  editor: Editor;
  props: T;
  /** Closes the panel and gives focus back to the document. */
  close(): void;
}

export interface Panel {
  component: ComponentType<PanelProps<never>>;
  /** `dialog`: centered and modal. `side`: docked at the right. `inline`: floats over the canvas, not modal. */
  kind: "dialog" | "side" | "inline";
}

const panels = new Map<string, Panel>();
export const registerPanel = (name: string, panel: Panel): void => void panels.set(name, panel);
export const getPanel = (name: string): Panel | undefined => panels.get(name);
