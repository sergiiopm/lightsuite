import { Suspense, lazy, useEffect, type ComponentType } from "react";
import { registerPanel, type Panel, type PanelProps } from "@/app/panels";

const waiting: (() => Promise<unknown>)[] = [];
/** Loads these when the window is idle, so the first use from the keyboard does not lose any key. */
export function preload(...loads: (() => Promise<unknown>)[]): void {
  waiting.push(...loads);
  const next = () => {
    void waiting.shift()?.().catch(() => undefined).then(() => { if (waiting.length) later(); });
  };
  const later = () => (typeof requestIdleCallback === "function" ? requestIdleCallback(next, { timeout: 2000 }) : setTimeout(next, 200));
  later();
}

/** Loads the code of a panel the first time it is opened. */
export function lazyPanel<T = undefined>(
  name: string, kind: Panel["kind"], load: () => Promise<{ default: ComponentType<PanelProps<T>> }>,
): void {
  const Inner = lazy(load) as unknown as ComponentType<PanelProps<T>>;
  const component = (props: PanelProps<T>) => {
    useEffect(() => () => {
      // Closing a dialog gives the focus to the element of the text, and the browser puts the cursor
      // at the start when an image or an equation was selected. This writes the selection again first.
      queueMicrotask(() => {
        const { editor } = props;
        if (!editor.isDestroyed && document.activeElement === editor.view.dom) editor.view.focus();
      });
    }, [props.editor]);
    return <Suspense fallback={null}><Inner {...props} /></Suspense>;
  };
  registerPanel(name, { kind, component: component as ComponentType<PanelProps<never>> });
}
