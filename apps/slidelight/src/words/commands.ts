/** The clipboard from a menu, and the spelling. */
import { t } from "@/app/i18n";
import { notify } from "@/app/messages";
import { formatShortcut } from "@/app/shortcuts";
import type { Deck } from "~/app/deck";
import { prefs, setPrefs } from "~/app/prefs";
import { registerCommands } from "~/shell/commands";
import "./locales";

const inScript = ({ script }: Deck) => script !== null;
const some = ({ script }: Deck) => script !== null && !script.view.state.selection.empty;
const clip = (action: "cut" | "copy") => ({ script }: Deck) => {
  script!.view.focus();
  document.execCommand(action);
};
/** The same as with the keys: whoever hears a paste gets it. */
async function paste({ script }: Deck, plain: boolean): Promise<void> {
  const { view } = script!;
  view.focus();
  const data = new DataTransfer();
  try {
    for (const item of await navigator.clipboard.read()) {
      for (const type of item.types) {
        if (plain && type !== "text/plain") continue;
        const blob = await item.getType(type);
        if (type.startsWith("image/")) data.items.add(new File([blob], `image.${type.slice(6)}`, { type }));
        else data.setData(type, await blob.text());
      }
    }
  } catch {
    notify({ text: t("spelling.pasteBlocked", { key: formatShortcut(plain ? "Mod+Shift+V" : "Mod+V") }) });
    return;
  }
  if (data.types.length) view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}

registerCommands([
  { id: "edit.cut", label: "spelling.cut", words: "spelling.clipWords", shortcut: "Mod+X", quietKey: true, enabled: some, run: clip("cut") },
  { id: "edit.copy", label: "spelling.copy", words: "spelling.clipWords", shortcut: "Mod+C", quietKey: true, enabled: some, run: clip("copy") },
  { id: "edit.paste", label: "spelling.paste", words: "spelling.clipWords", shortcut: "Mod+V", quietKey: true, enabled: inScript, run: (deck) => void paste(deck, false) },
  { id: "edit.pastePlain", label: "spelling.pastePlain", words: "spelling.clipWords", shortcut: "Mod+Shift+V", quietKey: true, enabled: inScript, run: (deck) => void paste(deck, true) },
  { id: "view.spelling", label: "spelling.toggle", words: "spelling.toggleWords", active: () => prefs.get().spelling, run: () => setPrefs({ spelling: !prefs.get().spelling }) },
]);
