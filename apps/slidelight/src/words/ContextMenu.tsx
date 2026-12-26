/** The menu of the script: how the word under the pointer is written, and what can be done with what is selected. After Doclight's. */
import { NodeSelection, TextSelection } from "prosemirror-state";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { MenuItem, MenuSeparator, Popover } from "@/ui";
import type { Deck } from "~/app/deck";
import { activeDeck } from "~/app/session";
import { follow } from "~/links/links";
import { linkAt, pictureIn, setLink } from "~/script/commands";
import { schema } from "~/script/schema";
import { CommandItem } from "~/shell/Tool";
import { correct, learn, misspellingAt, type Misspelling } from "./spelling";

/** Right click works on what is under the pointer, unless it is already selected. */
function selectUnder({ view }: NonNullable<Deck["script"]>, { clientX: left, clientY: top }: MouseEvent): void {
  const found = view.posAtCoords({ left, top });
  if (!found) return;
  const { selection, doc, tr } = view.state;
  if (!selection.empty && found.pos >= selection.from && found.pos <= selection.to) return;
  const isPicture = found.inside >= 0 && doc.nodeAt(found.inside)?.type === schema.nodes.picture;
  view.dispatch(tr.setSelection(isPicture ? NodeSelection.create(doc, found.inside) : TextSelection.near(doc.resolve(found.pos))));
}
interface Open { x: number; y: number; deck: Deck; found: Misspelling | null; late?: boolean }

export function ContextMenu() {
  const [open, setOpen] = useState<Open | null>(null);
  const [last, setLast] = useState(open);
  if (open && open !== last) setLast(open);
  useEffect(() => {
    let turn = 0;
    const under = (event: MouseEvent) => {
      const at = event.target as Element;
      const deck = activeDeck();
      return deck?.script && at.closest(".script .text") && !at.closest("input, button") ? deck : null;
    };
    const onPress = (event: PointerEvent) => {
      const deck = event.button === 2 ? under(event) : null;
      if (!deck) return;
      selectUnder(deck.script!, event);
      void misspellingAt(deck);
    };
    const onMenu = (event: MouseEvent) => {
      const deck = under(event);
      if (!deck || event.defaultPrevented) return;
      event.preventDefault();
      let { clientX: x, clientY: y } = event;
      // With its key it comes at the caret, and there is nothing under the pointer.
      if (event.button === 2) selectUnder(deck.script!, event);
      else ({ left: x, bottom: y } = deck.script!.view.coordsAtPos(deck.script!.view.state.selection.head));
      const mine = ++turn;
      // Asked at the press, so it is usually here. If it is not, the menu does not wait for it.
      const asking = misspellingAt(deck);
      void Promise.race([asking, new Promise<undefined>((resolve) => setTimeout(resolve, 0, undefined))]).then((found) => {
        if (mine !== turn || deck !== activeDeck()) return;
        const menu: Open = { x, y, deck, found: found ?? null };
        setOpen(menu);
        if (found === undefined) void asking.then((late) => { if (late) setOpen((shown) => (shown === menu ? { ...menu, found: late, late: true } : shown)); });
      });
    };
    window.addEventListener("pointerdown", onPress);
    window.addEventListener("contextmenu", onMenu);
    return () => {
      window.removeEventListener("pointerdown", onPress);
      window.removeEventListener("contextmenu", onMenu);
    };
  }, []);
  const shown = open ?? last;
  if (!shown) return null;
  return (
    <Popover key={`${shown.x},${shown.y}`} open={open !== null} onClose={() => setOpen(null)} anchor={shown} role="menu" label={t("spelling.menu")}>
      <Items {...shown} />
    </Popover>
  );
}

/** Makes room above for what arrived late, so that nothing moves under the pointer. */
function growUp(added: HTMLElement): void {
  const menu = added.closest<HTMLElement>(".ui-pop")!;
  const height = added.offsetHeight;
  const top = Number.parseFloat(menu.style.top);
  const border = menu.offsetHeight - menu.clientHeight;
  const before = Math.min(menu.scrollHeight - height + border, Number.parseFloat(menu.style.maxHeight));
  const room = Math.min(height, Math.max(0, top - 8));
  const { scrollTop } = menu;
  menu.style.top = `${top - room}px`;
  menu.style.maxHeight = `${before + room}px`;
  menu.scrollTop = scrollTop + height - room;
}
function Spelling({ deck, found, late }: { deck: Deck; found: Misspelling; late?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (late && ref.current) growUp(ref.current); }, [late]);
  return (
    <div ref={ref} role="none">
      {found.suggestions.map((word) => <MenuItem key={word} className="suggestion" onSelect={() => correct(deck, found, word)}>{word}</MenuItem>)}
      {!found.suggestions.length && <MenuItem disabled onSelect={() => undefined}>{t("spelling.none")}</MenuItem>}
      <MenuItem onSelect={() => void learn(deck, found)}>{t("spelling.add")}</MenuItem>
      <MenuSeparator />
    </div>
  );
}
function Items({ deck, found, late }: Open) {
  const { state } = deck.script!.view;
  const link = linkAt(state);
  return (
    <>
      {found && <Spelling deck={deck} found={found} late={late} />}
      <CommandItem id="edit.cut" /><CommandItem id="edit.copy" /><CommandItem id="edit.paste" /><CommandItem id="edit.pastePlain" />
      <MenuSeparator />
      {pictureIn(state) ? <><CommandItem id="picture.edit" /><CommandItem id="picture.replace" /></> : link ? (
        <>
          <MenuItem onSelect={() => follow(deck, link.href)}>{t("spelling.openLink")}</MenuItem>
          <CommandItem id="text.link">{t("spelling.editLink")}</CommandItem>
          <MenuItem onSelect={() => void deck.script!.run(setLink(null))}>{t("links.remove")}</MenuItem>
        </>
      ) : <CommandItem id="text.link" />}
      <MenuSeparator />
      <CommandItem id="slide.cut" /><CommandItem id="slide.copy" /><CommandItem id="slide.paste" />
      <CommandItem id="slide.duplicate" /><CommandItem id="slide.delete" />
    </>
  );
}
