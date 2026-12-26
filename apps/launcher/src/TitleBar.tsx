/** Title bar of the suite, after Doclight's, without tabs or a menu. */
import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { Icon } from "@/ui";
import { backend } from "./backend";
import { Mark } from "./Mark";

function WindowButtons() {
  const [maximized, setMaximized] = useState(false);
  const [state, setState] = useState("idle");
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => backend.onMaximizedChange(setMaximized), []);
  useEffect(() => backend.onMaximizeButton(setState), []);
  useEffect(() => {
    // Windows shows its snap layouts over this area, so it has to know where it is.
    const send = () => {
      const { x, y, width, height } = button.current!.getBoundingClientRect();
      void backend.setMaximizeButton({ x, y, width, height }).catch(() => undefined);
    };
    send();
    const watch = new ResizeObserver(send);
    watch.observe(document.documentElement);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="window-buttons">
      <button type="button" tabIndex={-1} aria-label={t("suite.minimize")} onClick={() => void backend.minimize()}><Icon name="min" /></button>
      <button ref={button} type="button" tabIndex={-1} data-state={state} aria-label={t(maximized ? "suite.restore" : "suite.maximize")} onClick={() => void backend.toggleMaximize()}>
        <Icon name={maximized ? "restore" : "max"} />
      </button>
      <button type="button" tabIndex={-1} className="window-close" aria-label={t("suite.closeWindow")} onClick={() => void backend.requestClose()}><Icon name="x" /></button>
    </div>
  );
}

export const TitleBar = () => (
  <header className="title" data-tauri-drag-region>
    <span className="brand" data-tauri-drag-region><Mark of="lightsuite" size={22} />Lightsuite</span>
    <div className="title-space" data-tauri-drag-region />
    <WindowButtons />
  </header>
);
