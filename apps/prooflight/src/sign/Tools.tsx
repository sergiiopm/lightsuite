import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button, IconButton } from "@/ui";
import { usePaper } from "~/app/session";
import { heldOf } from "~/mark/marks";
import { Gap, Push } from "~/shell/Bar";
import { Glyph } from "~/shell/Glyph";
import { Tool } from "~/shell/Tool";
import { edges, inkPath, isInk } from "./ink";
import { again, done, end, last, signing, useLast } from "./sign";

export function SignTools() {
  const now = useStore(signing);
  const kept = useStore(last);
  if (!now) return null;
  const { strokes, paper } = now;
  const good = isInk(strokes);
  const size = kept && edges(kept);
  return (
    <>
      <span className="say" role="status">{t(good ? "sign.goOn" : strokes.length ? "sign.tooShort" : "sign.where")}</span>
      <Gap />
      {kept && size && (
        <button type="button" className="last-sign" aria-label={t("sign.last")} data-tip={t("sign.last")} disabled={strokes.length > 0} onClick={() => void useLast(paper)}>
          <span>{t("sign.lastShort")}</span><svg viewBox={`-2 -2 ${size.right + 4} ${size.high + 4}`} aria-hidden="true"><path d={kept.map(inkPath).join("")} /></svg>
        </button>
      )}
      <IconButton label={t("sign.again")} text={t("sign.againShort")} disabled={!strokes.length} onClick={again}><Glyph name="again" /></IconButton>
      <Push />
      <Button onClick={() => end(paper)}>{t("common.cancel")}</Button><Button variant="primary" disabled={!good} onClick={() => void done()}>{t("sign.done")}</Button>
    </>
  );
}
/** One that is on the page. */
export function InkTools() {
  usePaper((paper) => heldOf(paper)?.id, undefined);
  return <><span className="where">{t("mark.ink")}</span><Tool id="ink.less" /><Tool id="ink.more" /><Tool id="mark.remove" keep text={t("mark.remove")} /><Gap /><span className="say">{t("sign.move")}</span></>;
}
