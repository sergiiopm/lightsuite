/** Wires the window, the documents and the features once the shell is on the page. */
import { backend } from "@/app/backend";
import { acceptDrops, closeAll, keepSnapshots, openLink, openWaiting, start, watchFiles } from "@/app/files";
import { followFonts } from "@/app/fonts";
import { host, readRegion } from "@/app/host";
import { getLanguage } from "@/app/i18n";
import { product, readProduct } from "@/app/product";
import { documents, setDocumentHooks } from "@/app/session";
import { followWindows } from "@/app/window-list";
import { join, listenToWindows, receive, settled } from "@/app/windows";
import { followSpelling } from "@/app/spelling";
import { editNote, editStory } from "@/app/story";
import { followTheme } from "@/app/theme";
import { goToBookmark, run } from "@/editor/core";
import { execute } from "@/shell/context";
import { registerShellCommands } from "@/shell/commands";
import { registerFeatures, setFeatureHost } from "@/features";
import { installKeys } from "@/shell/keys";
import { installTooltips } from "@/ui/tooltip";

document.documentElement.lang = getLanguage();
followTheme();
followSpelling();
setFeatureHost(host);
registerFeatures();
registerShellCommands();

export async function startApp(): Promise<void> {
  installTooltips();
  installKeys();
  setDocumentHooks({
    onEditStory: editStory,
    onOpenNote: editNote,
    onEditEquation: () => void execute("equation.edit"),
    onOpenLink({ editor }, { href, anchor }) {
      if (href) void openLink(anchor ? `${href}#${anchor}` : href);
      else if (anchor && run(editor, goToBookmark(anchor))) editor.view.focus();
    },
  });
  void readRegion();
  watchFiles();
  keepSnapshots();
  followFonts();
  acceptDrops();
  backend.onOpenFiles(() => void openWaiting());
  backend.onCloseRequested(async () => {
    await settled();
    return closeAll();
  });
  followWindows();
  listenToWindows();
  let title = "";
  const showTitle = () => {
    const { list, active } = documents.get();
    const view = list.find((item) => item.key === active);
    const { name } = product.get();
    const next = view ? `${view.title} - ${name}` : name;
    if (next === title) return;
    title = next;
    void backend.setTitle(next, view?.title ?? "");
  };
  documents.subscribe(showTitle);
  product.subscribe(showTitle);
  void readProduct();
  // A window that begins with the document of another one has nothing to open nor to recover.
  await start(await receive());
  // It can have been let go before this page was listening.
  await join();
}
