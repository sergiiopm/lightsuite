// The first one, because it has to hear the keys before anybody.
import "@/app/hold";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { getLanguage, t } from "@/app/i18n";
import { installTooltips } from "@/ui/tooltip";
import App from "~/App";
import { backend } from "~/app/backend";
import { acceptDrops, closeAll, keepSnapshots, openPaths, start, watchFiles } from "~/app/files";
import { followTheme } from "~/app/prefs";
import { decks } from "~/app/session";
import { installKeys } from "~/shell/keys";
import { prepare } from "~/stage/drawing";
import "~/index.css";

document.documentElement.lang = getLanguage();
for (const key of ["title", "note"] as const) document.documentElement.style.setProperty(`--say-${key}`, JSON.stringify(t(`script.${key}`)));
document.documentElement.style.setProperty("--say-full", JSON.stringify(t("script.full")));
followTheme();
void prepare();
flushSync(() => createRoot(document.getElementById("root")!).render(<App />));
installTooltips();
installKeys();
watchFiles();
keepSnapshots();
acceptDrops();
backend.onOpenFiles((paths) => void openPaths(paths));
backend.onCloseRequested(closeAll);
let title = "";
decks.subscribe(() => {
  const { list, active } = decks.get();
  const view = list.find(({ key }) => key === active);
  const next = view ? `${view.title} - Slidelight` : "Slidelight";
  if (next === title) return;
  title = next;
  void backend.setTitle(next);
});
void start();
