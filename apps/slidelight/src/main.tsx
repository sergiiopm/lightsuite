// The first one, because it has to hear the keys before anybody.
import "@/app/hold";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { getLanguage, t } from "@/app/i18n";
import { installTooltips } from "@/ui/tooltip";
import App from "~/App";
import { notify } from "@/app/messages";
import { BackendError, backend, describeError } from "~/app/backend";
import { acceptDrops, closeAll, keepSnapshots, openWaiting, start, watchFiles } from "~/app/files";
import { followTheme } from "~/app/prefs";
import { product, readProduct } from "~/app/product";
import { installPictures } from "~/looks/pictures";
import "~/find/commands";
import "~/words/commands";
import "~/looks/commands";
import "~/present/commands";
import "~/print/commands";
import "~/comments/commands";
import "~/footers/commands";
import "~/zoom/commands";
import "~/slides/commands";
import { decks } from "~/app/session";
import { leave } from "~/present/show";
import { installKeys } from "~/shell/keys";
import { installClipboard } from "~/stage/clipboard";
import "~/stage/commands";
import "~/format/commands";
import "~/format/paint";
import "~/table/commands";
import { prepare } from "~/stage/drawing";
import { nameLacks } from "~/print/lacks";
import { followSpelling } from "~/words/spelling";
import "~/index.css";

document.documentElement.lang = getLanguage();
for (const key of ["title", "text", "note"] as const) document.documentElement.style.setProperty(`--say-${key}`, JSON.stringify(t(`script.${key}`)));
nameLacks();
followTheme();
followSpelling();
void prepare();
flushSync(() => createRoot(document.getElementById("root")!).render(<App />));
installTooltips();
installKeys();
watchFiles();
keepSnapshots();
acceptDrops();
installPictures();
installClipboard();
backend.onOpenFiles(() => void openWaiting());
backend.onCloseRequested(() => {
  // Its questions would come up behind the presentation.
  leave();
  return closeAll();
});
let title = "";
const showTitle = () => {
  const { list, active } = decks.get();
  const view = list.find(({ key }) => key === active);
  const { name } = product.get();
  const next = view ? `${view.title} - ${name}` : name;
  if (next === title) return;
  title = next;
  void backend.setTitle(next);
};
decks.subscribe(showTitle);
product.subscribe(showTitle);
void readProduct();
// Nothing fails without a word, not even what nobody thought of.
window.addEventListener("unhandledrejection", ({ reason }) => {
  if (reason instanceof BackendError && reason.code === "closed") return;
  notify({ tone: "error", tag: "unexpected", text: t("files.unexpected", { reason: describeError(reason) }) });
});
void start();
