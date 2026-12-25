import { invoke } from "@tauri-apps/api/core";
import { listen, type EventCallback } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/lib/is-tauri";

/** What the title bar asks of the window. In a browser it does nothing. */
const run = (action: () => Promise<unknown>) => {
  if (isTauri()) void action().catch(() => undefined);
};

function follow<T>(event: string, callback: EventCallback<T>): () => void {
  if (!isTauri()) return () => undefined;
  const ready = listen<T>(event, callback);
  return () => void ready.then((stop) => stop()).catch(() => undefined);
}

export const minimize = () => run(() => getCurrentWindow().minimize());
export const toggleMaximize = () => run(() => getCurrentWindow().toggleMaximize());
export const requestClose = () => run(() => getCurrentWindow().close());

export function onMaximizedChange(callback: (maximized: boolean) => void): () => void {
  if (!isTauri()) return () => undefined;
  const read = () => run(async () => callback(await getCurrentWindow().isMaximized()));
  read();
  return follow("tauri://resize", read);
}

/** Where the maximize button is, so Windows can offer its snap layouts over it. */
export const setMaximizeButton = (area: { x: number; y: number; width: number; height: number }) => run(() => invoke("window_maximize_button", { area }));
export const onMaximizeButton = (callback: (state: string) => void) => follow<string>("maximize-button", ({ payload }) => callback(payload));
