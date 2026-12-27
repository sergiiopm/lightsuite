/** Thin calls to the Rust commands in `src-tauri`. Nothing else talks to them. */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Action, Id, Suite, Trouble } from "./model";

/** `listen` answers later than an effect may clean up, so stopping waits for it. */
function on<T>(event: string, listener: (payload: T) => void): () => void {
  let stopped = false;
  const listening = listen<T>(event, (message) => { if (!stopped) listener(message.payload); });
  return () => {
    stopped = true;
    void listening.then((stop) => stop());
  };
}

const native = {
  suite: () => invoke<Suite>("suite"),
  onSuite: (listener: (suite: Suite) => void) => on("suite", listener),
  /** What went wrong in work that was in line, or in an app that was opened. */
  onTrouble: (listener: (trouble: Trouble) => void) => on("trouble", listener),
  act: (app: Id, action: Action) => invoke<void>("act", { app, action }),
  openApp: (app: Id) => invoke<void>("open_app", { app }),
  /** Only a path of the lists. */
  openDocument: (app: Id, path: string) => invoke<void>("open_document", { app, path }),
  /** This window closes, and the one of the newer Lightsuite comes. */
  renew: () => invoke<void>("renew"),
  ready: () => invoke<void>("window_ready"),
  minimize: () => invoke<void>("window_minimize"),
  toggleMaximize: () => invoke<void>("window_toggle_maximize"),
  requestClose: () => invoke<void>("window_request_close"),
  onMaximizedChange(listener: (maximized: boolean) => void): () => void {
    const stop = on("window-maximized", listener);
    void invoke<boolean>("window_is_maximized").then(listener);
    return stop;
  },
  onMaximizeButton: (listener: (state: string) => void) => on("maximize-button", listener),
  setMaximizeButton: (area: { x: number; y: number; width: number; height: number }) => invoke<void>("window_maximize_button", { area }),
};
export type Backend = typeof native;

/** In a browser, while it is being drawn, the suite is made up. Not in what is built. */
export const backend: Backend = import.meta.env.DEV && !("__TAURI_INTERNALS__" in window) ? (await import("./backend.pretend")).pretend : native;
