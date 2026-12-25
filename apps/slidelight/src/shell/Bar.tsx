import { t, useLanguage } from "@/app/i18n";
import { useDeck } from "~/app/session";
import { LooksTools, PictureTools } from "~/looks/Looks";
import { Glyph } from "./Glyph";
import { Tool, shortcutOf } from "./Tool";

/** One bar, with what fits what is open: a script, or a deck that came from somewhere else. */
export function Bar() {
  useLanguage();
  const scripted = useDeck((deck) => deck.scripted, true);
  return (
    <div className="bar" role="toolbar" aria-label={t("app.tools")}>
      <div className="tools-room">
        <div className="tools">
          <div className="tool-group">
            <Tool id="view.script" icon={scripted ? "script" : "list"} label={scripted ? undefined : t("app.list")} /><Tool id="edit.undo" /><Tool id="edit.redo" />
          </div>
          <div className="tool-group" data-gap="">
            <Tool id="slide.new" /><Tool id="slide.duplicate" /><Tool id="slide.delete" />
          </div>
          <LooksTools />
          {scripted && (
            <>
              <div className="tool-group" data-gap="">
                <Tool id="text.bold"><span className="glyph">{t("app.boldLetter")}</span></Tool>
                <Tool id="text.italic"><span className="glyph glyph-italic">{t("app.italicLetter")}</span></Tool>
                <Tool id="text.bullets" /><Tool id="text.numbers" />
              </div>
              <div className="tool-group" data-gap=""><Tool id="slide.auto" icon="comp" label={t("app.autoTip")} text={t("app.auto")} /></div>
            </>
          )}
          <PictureTools />
        </div>
      </div>
      <Tool id="show.start" label={t("app.presentTip")} text={t("app.present")} />
      <Tool id="view.palette" className="tool-search"><SearchIcon /></Tool>
    </div>
  );
}
const SearchIcon = () => <><Glyph name="search" /><kbd>{shortcutOf("view.palette")}</kbd></>;
