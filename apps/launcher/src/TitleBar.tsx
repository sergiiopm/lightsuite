/** Title bar of the suite, after Doclight's, without tabs or a menu. */
import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button, Icon } from "@/ui";
import { backend } from "./backend";
import { Mark } from "./Mark";
import { renew, suite } from "./suite";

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

/** Of Lightsuite itself, beside its name as for the apps. Nobody has to press it: it is put when the window closes. */
function Renew() {
  const fresh = useStore(suite, (value) => value?.fresh);
  const busy = useStore(suite, (value) => value?.apps.some((app) => app.work) ?? false);
  const [going, setGoing] = useState(false);
  if (!fresh) return null;
  const press = async () => {
    if (going) return;
    setGoing(true);
    // If it goes well this window ends here.
    if (!(await renew())) setGoing(false);
  };
  return (
    <Button
      className="renew" disabled={busy} aria-disabled={going || undefined} aria-label={t(going ? "suite.renewing" : "suite.renew")}
      data-tip={going ? undefined : t("suite.renewTo", { version: fresh })} onClick={() => void press()}
    >
      {t(going ? "suite.updating" : "suite.update")}
    </Button>
  );
}

export const TitleBar = () => (
  <header className="title" data-tauri-drag-region>
    <span className="brand" data-tauri-drag-region><Mark of="lightsuite" size={22} />Lightsuite</span>
    <Renew />
    <div className="title-space" data-tauri-drag-region />
    <WindowButtons />
  </header>
);
