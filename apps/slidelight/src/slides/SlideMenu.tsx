/** The menu of the slides in the list of a deck without a script, and the end of what a paste offers. */
import { useEffect, useState } from "react";
import { formatShortcut } from "@/app/shortcuts";
import { t } from "@/app/i18n";
import { MenuItem, MenuSeparator, Popover } from "@/ui";
import type { Deck } from "~/app/deck";
import { activeDeck, useDeck } from "~/app/session";
import { execute } from "~/shell/commands";
import { CommandItem } from "~/shell/Tool";
import { late } from "./clipboard";
import { several, slideAt } from "./marks";

const Clip = ({ id, keys, off, children }: { id: string; keys: string; off?: boolean; children: string }) => (
  <MenuItem data-command={id} shortcut={formatShortcut(keys)} disabled={off} onSelect={() => execute(id)}>{children}</MenuItem>
);

export function SlideMenu() {
  const [open, setOpen] = useState<{ x: number; y: number; deck: Deck } | null>(null);
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  const arrived = useDeck((deck) => deck.arrived !== null, false);
  useEffect(() => {
    const deck = activeDeck();
    if (!arrived && deck) late(deck);
  }, [arrived]);
  useEffect(() => {
    const onMenu = (event: MouseEvent) => {
      const deck = activeDeck();
      const id = deck ? slideAt(event.target, deck) : null;
      if (!deck || id === null || event.defaultPrevented || !(document.getSelection()?.isCollapsed ?? true)) return;
      event.preventDefault();
      if (!several(deck).includes(id)) deck.go(id);
      const byKey = event.button !== 2;
      const { left, bottom } = (event.target as Element).getBoundingClientRect();
      setOpen({ x: byKey ? left : event.clientX, y: byKey ? bottom : event.clientY, deck });
    };
    window.addEventListener("contextmenu", onMenu);
    return () => window.removeEventListener("contextmenu", onMenu);
  }, []);
  const shown = open ?? last;
  if (!shown) return null;
  const only = shown.deck.order.length < 2;
  return (
    <Popover key={`${shown.x},${shown.y}`} open={open !== null} onClose={() => setOpen(null)} anchor={shown} role="menu" label={t("slides.menu")}>
      <Clip id="slide.cut" keys="Mod+X" off={only}>{t("spelling.cut")}</Clip>
      <Clip id="slide.copy" keys="Mod+C">{t("spelling.copy")}</Clip>
      <Clip id="slide.paste" keys="Mod+V">{t("spelling.paste")}</Clip>
      {shown.deck.arrived?.otherLook && <CommandItem id="slide.keepLook" />}
      <MenuSeparator />
      <CommandItem id="slide.new" /><CommandItem id="slide.duplicate" /><CommandItem id="slide.delete" />
      <MenuSeparator />
      <CommandItem id="slide.hide" />
    </Popover>
  );
}
