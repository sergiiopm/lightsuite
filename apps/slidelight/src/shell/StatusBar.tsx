import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { isDark, prefs } from "~/app/prefs";
import { decks, useDeck } from "~/app/session";
import { execute } from "./commands";

export function StatusBar() {
  useLanguage();
  useStore(prefs);
  const { at, total } = useDeck((deck) => ({ at: deck.index + 1, total: deck.order.length }), { at: 1, total: 1 });
  const saving = useStore(decks, ({ list, active }) => list.find(({ key }) => key === active)?.saving ?? false);
  return (
    <footer className="status">
      <div><span className="status-slide">{t("app.slide", { at, total })}</span><span role="status">{saving ? t("app.saving") : ""}</span></div>
      <div onMouseDown={(event) => event.preventDefault()}><button type="button" onClick={() => execute("view.theme")}>{t(isDark() ? "app.light" : "app.dark")}</button></div>
    </footer>
  );
}
