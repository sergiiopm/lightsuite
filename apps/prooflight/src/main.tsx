// The first one, because it has to hear the keys before anybody.
import "@/app/hold";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { getLanguage, t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { installTooltips } from "@/ui/tooltip";
import App from "~/App";
import { BackendError, backend, describeError } from "~/app/backend";
import { acceptDrops, closeAll, keepSnapshots, openPaths, start, watchFiles } from "~/app/files";
import { followTheme } from "~/app/prefs";
import { papers } from "~/app/session";
import "~/areas";
import { installKeys } from "~/shell/keys";
import { drops } from "~/table/carry";
import "~/index.css";

document.documentElement.lang = getLanguage();
followTheme();
flushSync(() => createRoot(document.getElementById("root")!).render(<App />));
installTooltips();
installKeys();
watchFiles();
keepSnapshots();
acceptDrops(drops);
backend.onOpenFiles((paths) => void openPaths(paths));
backend.onCloseRequested(closeAll);
let title = "";
papers.subscribe(() => {
  const { list, active } = papers.get();
  const view = list.find(({ key }) => key === active);
  const next = view ? `${view.title} - Prooflight` : "Prooflight";
  if (next === title) return;
  title = next;
  void backend.setTitle(next);
});
// Nothing fails without a word, not even what nobody thought of.
window.addEventListener("unhandledrejection", ({ reason }) => {
  if (reason instanceof BackendError && reason.code === "closed") return;
  notify({ tone: "error", tag: "unexpected", text: t("files.unexpected", { reason: describeError(reason) }) });
});
void start();
