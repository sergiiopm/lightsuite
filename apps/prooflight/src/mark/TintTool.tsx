/** Highlights with the last color, and beside it the others. */
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { IconButton, Menu } from "@/ui";
import { prefs, setPrefs } from "~/app/prefs";
import { execute } from "~/shell/commands";
import { Glyph } from "~/shell/Glyph";
import { Tool } from "~/shell/Tool";
import { css, TINTS, tintOf, type Tint } from "./marks";

const color = (tint: Tint) => css(TINTS[tint].map((value) => value / 255));
export function TintTool() {
  const tint = useStore(prefs, (now) => tintOf(now.tint));
  return (
    <>
      <Tool id="mark.highlight" keep text={t("mark.do")}><Glyph name="mark" /><i className="tint-line" style={{ background: color(tint) }} /></Tool>
      <Menu label={t("mark.color")} trigger={(props) => <IconButton label={t("mark.color")} caret className="caret-only" {...props} />}>
        <div className="tints">
          {(Object.keys(TINTS) as Tint[]).map((name) => (
            <button key={name} type="button" role="menuitemradio" aria-checked={name === tint} aria-pressed={name === tint} className="tint" aria-label={t(`mark.${name}`)} data-tip={t(`mark.${name}`)} style={{ background: color(name) }}
              onClick={(event) => { event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover(); setPrefs({ tint: name }); execute("mark.highlight"); }} />
          ))}
        </div>
      </Menu>
    </>
  );
}
