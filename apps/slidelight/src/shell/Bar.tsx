import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { t, useLanguage } from "@/app/i18n";
import { Toolbar, type ToolGroup } from "@/shell/Toolbar";
import { Menu, MenuSeparator, IconButton, fromKeyboard } from "@/ui";
import { activeDeck, useDeck } from "~/app/session";
import { back } from "~/format/commands";
import { PaintTools } from "~/format/PaintTools";
import { useTextTools } from "~/format/Tools";
import { LooksTools, PictureTools } from "~/looks/Looks";
import { pictureOf } from "~/looks/open";
import { ALIGNMENTS, INSERTS, ORDERS } from "~/stage/commands";
import { TableMenu, tableTools } from "~/table/Tools";
import { tableOf } from "~/table/commands";
import { Glyph } from "./Glyph";
import type { GlyphName } from "./icons";
import { PresentMenu } from "~/present/Menu";
import { CommandItem, Tool, shortcutOf } from "./Tool";

function ToolMenu({ name, icon, groups, pressed }: { name: string; icon: GlyphName; groups: readonly (readonly string[])[]; pressed?: boolean }) {
  return (
    <Menu label={name} trigger={(props) => <IconButton label={name} caret pressed={pressed} {...props}><Glyph name={icon} /></IconButton>}>
      {() => groups.map((ids, index) => <Fragment key={ids[0]}>{index > 0 && <MenuSeparator />}{ids.map((id) => <CommandItem key={id} id={id} />)}</Fragment>)}
    </Menu>
  );
}

/** What the bar is about: a slide, letters, shapes, a picture, or a table. */
type Kind = "slide" | "text" | "shape" | "picture" | "table";

function useGroups(kind: Kind, scripted: boolean, drawing: boolean): ToolGroup[] {
  const text = useTextTools(scripted && kind === "text");
  const insert: ToolGroup = { id: "insert", priority: 8, gap: true, content: <><ToolMenu name={t("stage.insert")} icon="shape" groups={[INSERTS]} pressed={drawing || undefined} /><Tool id="picture.insert" /><TableMenu /></> };
  const slides: ToolGroup[] = [
    { id: "new", priority: 9, gap: true, content: <Tool id="slide.new" /> },
    { id: "slide", priority: 3, content: <><Tool id="slide.duplicate" /><Tool id="slide.delete" /></> },
    { id: "looks", priority: 8, content: <LooksTools /> },
    ...(scripted ? [{ id: "auto", priority: 5, gap: true, content: <Tool id="slide.auto" icon="comp" label={t("app.autoTip")} text={t("app.auto")} /> }] : []),
  ];
  const place: ToolGroup = { id: "place", priority: 9, gap: true, content: (
    <><ToolMenu name={t("stage.align")} icon="align" groups={ALIGNMENTS} /><ToolMenu name={t("stage.order")} icon="order" groups={ORDERS} /><Tool id="shape.delete" /></>
  ) };
  switch (kind) {
    case "slide": return [insert, ...slides];
    case "text": return [...text, insert, ...slides];
    case "shape": return [...text, { id: "paint", priority: 6, gap: true, content: <PaintTools /> }, place, { ...insert, priority: 5 }];
    case "table": return [...tableTools(), ...text, place, { ...insert, priority: 5 }];
    case "picture": return [{ id: "picture", priority: 9, gap: true, content: <PictureTools /> }, place, insert];
  }
}

/** One bar, with what fits what is taken. */
export function Bar() {
  useLanguage();
  const bar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(() => innerWidth);
  useLayoutEffect(() => {
    const watch = new ResizeObserver(([entry]) => setRoom(Math.round(entry.contentRect.width)));
    watch.observe(bar.current!);
    return () => watch.disconnect();
  }, []);
  const [scripted, kind, drawing] = useDeck<[boolean, Kind, boolean]>((deck) => [
    deck.scripted,
    // While its text is written, the tools of the shape stay where they were.
    tableOf(deck) ? "table" : deck.canvas?.writer ? "shape" : pictureOf(deck) ? "picture" : deck.taken.length ? "shape" : deck.scripted ? "text" : "slide",
    deck.drawing !== null,
  ], [true, "text", false]);
  const groups = useGroups(kind, scripted, drawing);
  // The tools fade in only when the pointer brought them.
  const [now, setNow] = useState<{ kind: Kind; fade: boolean }>({ kind, fade: false });
  if (now.kind !== kind) setNow({ kind, fade: !fromKeyboard() });
  return (
    <div className="bar" ref={bar} role="toolbar" aria-label={t("app.tools")} onKeyDown={moveWithArrows}>
      <Tool id="view.script" icon={scripted ? "script" : "list"} label={scripted ? undefined : t("app.list")} /><Tool id="edit.undo" /><Tool id="edit.redo" /><i className="gap" />
      <div className="tools-room" key={kind} data-fade={now.fade || undefined}><Toolbar groups={groups} context={kind} room={room} /></div>
      <Tool id="show.start" label={t("app.presentTip")} text={t("app.present")} />
      <PresentMenu />
      <Tool id="view.palette" className="tool-search"><SearchIcon /></Tool>
    </div>
  );
}
const SearchIcon = () => <><Glyph name="search" /><kbd>{shortcutOf("view.palette")}</kbd></>;

/** One stop with Tab, and the arrows inside, as a toolbar should. */
function moveWithArrows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key === "Escape" || (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.target.closest("[popover]"))) {
    // The rest of the key would reach the text and replace what is selected.
    event.preventDefault();
    const deck = activeDeck();
    if (deck) back(deck);
    return;
  }
  const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  const from = event.target as HTMLElement;
  if (!direction || from.closest("[popover]") || from instanceof HTMLInputElement) return;
  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled),input")].filter((item) => !item.closest("[popover]"));
  const at = stops.indexOf(from);
  if (at < 0) return;
  event.preventDefault();
  stops[(at + direction + stops.length) % stops.length].focus();
}
