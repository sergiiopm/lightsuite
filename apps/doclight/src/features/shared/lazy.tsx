import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { holdKeys } from "@/app/hold";
import { registerPanel, type Panel, type PanelProps } from "@/app/panels";

let waiting: (() => Promise<unknown>)[] = [];
let running = false;
const later = (next: () => void) => (typeof requestIdleCallback === "function" ? requestIdleCallback(next, { timeout: 2000 }) : setTimeout(next, 200));
function next(): void {
  const load = waiting.shift();
  if (!load) return void (running = false);
  void load().catch(() => undefined).then(() => later(next));
}
function start(): void {
  if (running) return;
  running = true;
  later(next);
}
/** Loads these when the window is idle, one by one, and before the panels. */
export function preload(...loads: (() => Promise<unknown>)[]): void {
  waiting = [...loads, ...waiting];
  start();
}

/** The code of a panel does not weigh on the start. It loads when the window is idle, or when the panel is opened. */
export function lazyPanel<T = undefined>(
  name: string, kind: Panel["kind"], load: () => Promise<{ default: ComponentType<PanelProps<T>> }>,
): void {
  let loaded: ComponentType<PanelProps<T>> | null = null;
  const read = () => load().then((module) => {
    loaded = module.default;
    return module;
  });
  waiting.push(read);
  start();
  const Later = lazy(read) as unknown as ComponentType<PanelProps<T>>;
  const component = (props: PanelProps<T>) => {
    // Already here, it opens within the key that asked for it. The other way, the next keys wait for it.
    const [Now] = useState(() => loaded);
    const release = useRef<((arrived: boolean) => void) | null>(null);
    useEffect(() => () => {
      release.current?.(false);
      // Closing a dialog gives the focus to the element of the text, and the browser puts the cursor
      // at the start when an image or an equation was selected. This writes the selection again first.
      queueMicrotask(() => {
        const { editor } = props;
        if (!editor.isDestroyed && document.activeElement === editor.view.dom) editor.view.focus();
      });
    }, [props.editor]);
    if (Now) return <Now {...props} />;
    return (
      <Suspense fallback={<Effect run={() => { release.current ??= holdKeys(); }} />}>
        <Later {...props} />
        <Effect late run={() => release.current?.(true)} />
      </Suspense>
    );
  };
  registerPanel(name, { kind, component: component as ComponentType<PanelProps<never>> });
}

/** Runs when it is drawn. `late` is after the effects of what goes before it, such as taking the focus. */
function Effect({ run, late }: { run(): void; late?: boolean }) {
  useLayoutEffect(() => { if (!late) run(); }, []);
  useEffect(() => { if (late) run(); }, []);
  return null;
}
