import { Fragment } from "react";
import { t, useLanguage } from "@/app/i18n";
import { Menu, MenuSeparator, IconButton } from "@/ui";
import { useDeck } from "~/app/session";
import { LooksTools, PictureTools } from "~/looks/Looks";
import { ALIGNMENTS, INSERTS, ORDERS } from "~/stage/commands";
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

/** One bar, with what fits what is open: a script, or a deck that came from somewhere else. */
export function Bar() {
  useLanguage();
  const [scripted, shapes, drawing] = useDeck((deck) => [deck.scripted, deck.taken.length > 0, deck.drawing !== null], [true, false, false]);
  return (
    <div className="bar" role="toolbar" aria-label={t("app.tools")}>
      <div className="tools-room">
        <div className="tools">
          <div className="tool-group">
            <Tool id="view.script" icon={scripted ? "script" : "list"} label={scripted ? undefined : t("app.list")} /><Tool id="edit.undo" /><Tool id="edit.redo" />
          </div>
          <div className="tool-group" data-gap=""><ToolMenu name={t("stage.insert")} icon="shape" groups={[INSERTS]} pressed={drawing || undefined} /><Tool id="picture.insert" /></div>
          {shapes ? (
            <><div className="tool-group" data-gap="">
              <ToolMenu name={t("stage.align")} icon="align" groups={ALIGNMENTS} /><ToolMenu name={t("stage.order")} icon="order" groups={ORDERS} /><Tool id="shape.delete" />
            </div><PictureTools /></>
          ) : <><div className="tool-group" data-gap="">
            <Tool id="slide.new" /><Tool id="slide.duplicate" /><Tool id="slide.delete" />
          </div>
          <LooksTools />
          {scripted && (
            <>
              <div className="tool-group" data-gap="">
                <Tool id="text.bold"><span className="glyph">{t("app.boldLetter")}</span></Tool>
                <Tool id="text.italic"><span className="glyph glyph-italic">{t("app.italicLetter")}</span></Tool>
                <Tool id="text.link" />
                <Tool id="text.bullets" /><Tool id="text.numbers" />
              </div>
              <div className="tool-group" data-gap=""><Tool id="slide.auto" icon="comp" label={t("app.autoTip")} text={t("app.auto")} /></div>
            </>
          )}</>}
        </div>
      </div>
      <Tool id="show.start" label={t("app.presentTip")} text={t("app.present")} />
      <PresentMenu />
      <Tool id="view.palette" className="tool-search"><SearchIcon /></Tool>
    </div>
  );
}
const SearchIcon = () => <><Glyph name="search" /><kbd>{shortcutOf("view.palette")}</kbd></>;
