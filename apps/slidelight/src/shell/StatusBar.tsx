import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { isDark, prefs } from "~/app/prefs";
import { decks, useDeck } from "~/app/session";
import { CommentCount } from "~/comments/Marks";
import { ZoomTools } from "~/zoom/ZoomTools";
import { execute } from "./commands";

export function StatusBar() {
  useLanguage();
  useStore(prefs);
  const { at, total, hidden } = useDeck((deck) => ({ at: deck.index + 1, total: deck.order.length, hidden: deck.slide?.hidden ?? false }), { at: 1, total: 1, hidden: false });
  const saving = useStore(decks, ({ list, active }) => list.find(({ key }) => key === active)?.saving ?? false);
  return (
    <footer className="status">
      <div><span className="status-slide">{t("app.slide", { at, total })}</span>{hidden && <span className="status-hidden">{t("app.hiddenSlide")}</span>}<CommentCount /><span role="status">{saving ? t("app.saving") : ""}</span></div>
      <div onMouseDown={(event) => event.preventDefault()}><button type="button" onClick={() => execute("view.theme")}>{t(isDark() ? "app.light" : "app.dark")}</button><ZoomTools /></div>
    </footer>
  );
}
