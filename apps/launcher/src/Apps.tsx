import { useLayoutEffect, useRef } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button, IconButton, Menu, MenuItem } from "@/ui";
import { Mark } from "./Mark";
import { NAMES, OPENS, type AppState } from "./model";
import { act, openApp, suite } from "./suite";

/** One button in one place, whatever it does, so that the focus stays on it and nothing moves. */
function Main({ id, installed, work }: AppState) {
  const app = NAMES[id];
  const does = installed ? "open" : "install";
  return (
    <Button
      className="row-main" data-main aria-label={t(work ? `suite.${work}App` : `suite.${does}App`, { app })} aria-disabled={work ? true : undefined}
      onClick={() => { if (!work) void (installed ? openApp(id) : act(id, "install")); }}
    >
      {t(`suite.${work ?? does}`)}
    </Button>
  );
}

/** It goes away when the work begins, and leaves the focus to the button that tells how it goes. */
function Update({ id, offered }: AppState) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current!;
    const main = button.closest("[data-line]")?.querySelector<HTMLElement>("[data-main]");
    return () => { if (document.activeElement === button) main?.focus(); };
  }, []);
  return (
    <Button
      ref={ref} variant="primary" className="row-update" aria-label={t("suite.updateApp", { app: NAMES[id] })}
      data-tip={t("suite.updateTo", { version: offered ?? "" })} onClick={() => void act(id, "update")}
    >
      {t("suite.update")}
    </Button>
  );
}

function Row({ app }: { app: AppState }) {
  const { id, installed, offered, update, work } = app;
  const name = NAMES[id];
  return (
    <li className="app" data-line>
      <Mark of={id} size={28} />
      <div className="app-what">
        <h2>{name}</h2>
        <small>{OPENS[id]}</small>
      </div>
      <span className="app-version">{installed ?? offered}</span>
      {update && !work && <Update {...app} />}
      <Main {...app} />
      <span className="app-more">
        {installed && !work && (
          <Menu align="end" label={t("suite.moreApp", { app: name })} trigger={(props) => <IconButton icon="dots" label={t("suite.moreApp", { app: name })} {...props} />}>
            <MenuItem onSelect={() => void act(id, "uninstall")}>{t("suite.uninstall")}</MenuItem>
          </Menu>
        )}
      </span>
    </li>
  );
}

export function Apps() {
  const apps = useStore(suite, (value) => value?.apps);
  return <ul className="apps" aria-label={t("suite.apps")}>{apps?.map((app) => <Row key={app.id} app={app} />)}</ul>;
}
