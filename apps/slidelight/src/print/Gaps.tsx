/** Which pages come out with something missing, before they do. */
import { useEffect, useState } from "react";
import { getLanguage, t } from "@/app/i18n";
import type { Lacks } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { lackName, lacksOf, MISSING, simplerSaid } from "./lacks";

/** Lines that fit without a bar of their own. */
const MOST = 4;

export function Gaps({ deck, hidden }: { deck: Deck; hidden: boolean }) {
  const [lacks, setLacks] = useState<Omit<Lacks, "fonts">>({ objects: [], simpler: [] });
  useEffect(() => {
    let stale = false;
    void lacksOf(deck).then((all) => { if (!stale) setLacks(all); }, () => undefined);
    return () => { stale = true; };
  }, [deck]);
  const goes = ([slide]: [number, ...unknown[]]) => deck.slides.has(slide) && (hidden || !deck.slides.get(slide)!.hidden);
  const found = lacks.objects.filter(goes);
  const simpler = simplerSaid(lacks.simpler.filter(goes));
  if (!found.length) return simpler ? <div className="print-gaps" role="note"><p>{simpler}</p></div> : null;
  const shown = found.length > MOST ? found.slice(0, MOST - 1) : found;
  const names = (kinds: string[]) => new Intl.ListFormat(getLanguage(), { type: "conjunction" }).format([...new Set(kinds)].map((kind, index) => {
    const name = lackName(kind);
    return index && name !== "SmartArt" ? name.charAt(0).toLocaleLowerCase() + name.slice(1) : name;
  }));
  return (
    <div className="print-gaps" role="note">
      <b>{t("lacks.title", { count: found.length })}</b>
      <ul>
        {shown.map(([slide, kinds]) => <li key={slide}><span>{t("lacks.at", { at: deck.order.indexOf(slide) + 1 })}</span>{names(kinds)}</li>)}
        {shown.length < found.length && <li>{t("lacks.more", { count: found.length - shown.length })}</li>}
      </ul>
      {found.some(([, kinds]) => kinds.some((kind) => !MISSING.includes(kind))) && <p>{t("lacks.why")}</p>}
      {found.some(([, kinds]) => kinds.some((kind) => MISSING.includes(kind))) && <p>{t("lacks.whyMissing")}</p>}
      {simpler && <p>{simpler}</p>}
    </div>
  );
}
