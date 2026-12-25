/** Wires the window, the documents and the features once the shell is on the page. */
import { backend } from "@/app/backend";
import { acceptDrops, closeAll, keepSnapshots, openLink, openPaths, start, watchFiles } from "@/app/files";
import { host } from "@/app/host";
import { getLanguage } from "@/app/i18n";
import { documents, setDocumentHooks } from "@/app/session";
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
  watchFiles();
  keepSnapshots();
  acceptDrops();
  backend.onOpenFiles((paths) => void openPaths(paths));
  backend.onCloseRequested(closeAll);
  let title = "";
  documents.subscribe(() => {
    const { list, active } = documents.get();
    const view = list.find((item) => item.key === active);
    const next = view ? `${view.title} - Doclight` : "Doclight";
    if (next === title) return;
    title = next;
    void backend.setTitle(next);
  });
  await start();
}
