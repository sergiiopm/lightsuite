import type { KeyboardEvent } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button } from "@/ui";
import { sizeOf, tellLost } from "~/app/lost";
import { Gap, Push } from "~/shell/Bar";
import { apply, choose, end, isLevel, LEVELS, shrinking, under, worth } from "./shrink";

export function ShrinkTools() {
  const now = useStore(shrinking);
  if (!now) return null;
  const { size, proofs, shown, before, busy } = now;
  const good = worth(now);
  const missed = !isLevel(size) && shown !== null && !busy && shown.bytes > size.under;
  const why = busy ? "" : missed ? t("shrink.noMore") : !good ? t("shrink.already") : tellLost(shown!.lost).filter(({ grave }) => grave).map(({ text }) => text).join(" ");
  const arrows = (event: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (LEVELS.indexOf(isLevel(size) ? size : "medium") + by + LEVELS.length) % LEVELS.length;
    void choose(LEVELS[next]);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <>
      <span className="where">{t("shrink.short")}</span>
      <span className="levels" role="radiogroup" aria-label={t("shrink.level")} onKeyDown={arrows}>
        {LEVELS.map((level) => (
          <button key={level} type="button" role="radio" aria-checked={size === level} tabIndex={size === level || (!isLevel(size) && level === "medium") ? 0 : -1} data-level={level} onClick={() => void choose(level)}>
            {t(`shrink.${level}`)}<small>{proofs[level] ? sizeOf(proofs[level].bytes) : "…"}</small>
          </button>
        ))}
      </span>
      <label className="limit">{t("shrink.under")}<input className="ui-input" inputMode="decimal" autoComplete="off" aria-label={t("shrink.underLong")} placeholder="5" value={now.under} onChange={(event) => under(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void apply(); } if (event.key === "Escape") { event.stopPropagation(); end(now.paper); } }} />MB</label>
      <Gap />
      <span className="sum" role="status">{before !== null && <span>{sizeOf(before)} → </span>}<b>{shown && !busy ? sizeOf(shown.bytes) : "…"}</b></span>
      <span className="say">{why}</span>
      <Push />
      <Button onClick={() => end(now.paper)}>{t("common.cancel")}</Button><Button variant="primary" disabled={busy || !good} onClick={() => void apply()}>{t("shrink.apply")}</Button>
    </>
  );
}
