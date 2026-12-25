import { useState } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button, Checkbox, Dialog, TextField } from "@/ui";
import type { Deck } from "~/app/deck";
import type { Footers } from "~/app/model";
import { footing } from "./open";

export function FootersDialog() {
  const deck = useStore(footing);
  return deck && <Choice key={deck.key} deck={deck} />;
}

function Choice({ deck }: { deck: Deck }) {
  // As the slide was when the dialog opened.
  const [slide] = useState(deck.current);
  const [had] = useState<Footers>(() => deck.slide?.footers ?? {});
  const [today] = useState(() => new Date().toLocaleDateString(deck.language, { day: "2-digit", month: "2-digit", year: "numeric" }));
  const [number, setNumber] = useState(had.number ?? false);
  const [dated, setDated] = useState(had.date !== undefined);
  const [auto, setAuto] = useState(had.date?.auto ?? true);
  const [date, setDate] = useState(had.date && !had.date.auto ? had.date.text : today);
  const [footed, setFooted] = useState(had.footer !== undefined);
  const [footer, setFooter] = useState(had.footer ?? "");
  const [covers, setCovers] = useState(true);
  const close = () => footing.set(null);
  const apply = (slides: number[], onCovers: boolean) => {
    close();
    void deck.edit({
      type: "footers", slides, covers: onCovers,
      // Without words there is nothing to show.
      footers: { ...(number && { number }), ...(dated && (auto || date.trim()) && { date: { text: auto ? today : date.trim(), auto } }), ...(footed && footer.trim() && { footer: footer.trim() }) },
    });
  };
  const all = () => apply([...deck.order], !covers);
  return (
    <Dialog title={t("footers.title")} width={440} onClose={close} onSubmit={all} footer={
      <><Button onClick={() => apply([slide], true)}>{t("footers.one")}</Button><Button variant="primary" type="submit">{t("footers.all")}</Button></>
    }>
      <div className="foot">
        <Checkbox checked={number} onChange={setNumber}>{t("footers.number")}</Checkbox>
        <div>
          <Checkbox checked={dated} onChange={setDated}>{t("footers.date")}</Checkbox>
          {dated && (
            <div className="foot-more" role="radiogroup" aria-label={t("footers.date")}>
              <label><input type="radio" name="foot-date" checked={auto} onChange={() => setAuto(true)} />{t("footers.today", { date: today })}</label>
              <label><input type="radio" name="foot-date" checked={!auto} onChange={() => setAuto(false)} />{t("footers.fixed")}</label>
              {!auto && <TextField aria-label={t("footers.dateText")} value={date} onChange={setDate} />}
            </div>
          )}
        </div>
        <div>
          <Checkbox checked={footed} onChange={setFooted}>{t("footers.footer")}</Checkbox>
          {footed && <div className="foot-more"><TextField aria-label={t("footers.footerText")} value={footer} onChange={setFooter} /></div>}
        </div>
        <div className="foot-covers"><Checkbox checked={covers} onChange={setCovers}>{t("footers.covers")}</Checkbox></div>
      </div>
    </Dialog>
  );
}
