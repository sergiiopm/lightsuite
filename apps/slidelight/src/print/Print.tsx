import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { Button, Checkbox, Dialog, Select } from "@/ui";
import type { Deck } from "~/app/deck";
import { Gaps } from "./Gaps";
import { printPaper, printing, savePdf } from "./output";
import { build, chosenSlides, MARGIN, pagesOf, paper, PER_PAGE, type Choice, type Kind } from "./sheets";

const KINDS: readonly Kind[] = ["slides", "notes", "handout"];
/** As it was left, until the window closes. */
let last: Choice = { kind: "slides", per: 6, hidden: false };

export function Print() {
  const deck = useStore(printing);
  return deck && <PrintDialog key={deck.key} deck={deck} />;
}

function PrintDialog({ deck }: { deck: Deck }) {
  const [choice, setChoice] = useState<Choice>(last);
  /** The dialog for the file is open. */
  const [asking, setAsking] = useState(false);
  const hidden = deck.order.filter((id) => deck.slides.get(id)?.hidden).length;
  const slides = chosenSlides(deck, choice).length;
  const pages = pagesOf(slides, choice);
  const set = (patch: Partial<Choice>) => setChoice((now) => (last = { ...now, ...patch }));
  const close = () => printing.set(null);
  const none = slides === 0 || asking;
  const toFile = async () => {
    setAsking(true);
    await savePdf(deck, choice, close);
    setAsking(false);
  };
  const toPaper = () => {
    close();
    void printPaper(deck, choice);
  };
  return (
    <Dialog title={t("print.title")} width={640} onClose={close} onSubmit={() => { if (!none) void toFile(); }} footer={
      <><span className="print-count" aria-live="polite">{slides === 0 ? t("print.empty") : pages !== null && t("print.pages", { count: pages })}</span>
        <Button disabled={none} onClick={toPaper}>{t("print.paper")}</Button><Button variant="primary" type="submit" disabled={none}>{t("print.pdf")}</Button></>
    }>
      <div className="print-choice">
        <Preview deck={deck} choice={choice} />
        <fieldset disabled={asking}>
          <legend className="ui-hidden">{t("print.what")}</legend>
          {KINDS.map((kind) => (
            <label key={kind} className="print-kind">
              <input type="radio" name="print-kind" value={kind} checked={choice.kind === kind} data-autofocus={choice.kind === kind ? "" : undefined} onChange={() => set({ kind })} />
              <span><b>{t(`print.${kind}`)}</b><small>{t(`print.${kind}Hint`)}</small></span>
            </label>
          ))}
          {choice.kind === "handout" && (
            <Select className="print-per" label={t("print.per")} value={String(choice.per)} onChange={(per) => set({ per: Number(per) as Choice["per"] })}
              options={PER_PAGE.map((per) => ({ value: String(per), label: per === 3 ? t("print.lines") : String(per) }))} />
          )}
          {hidden > 0 && <div className="print-hidden"><Checkbox checked={choice.hidden} onChange={(on) => set({ hidden: on })}>{t("print.hidden", { count: hidden })}</Checkbox></div>}
        </fieldset>
      </div>
      <Gaps deck={deck} hidden={choice.hidden} />
    </Dialog>
  );
}

/** Pixels of the box where the page is shown. */
const ROOM = 272;
function Preview({ deck, choice }: { deck: Deck; choice: Choice }) {
  const place = useRef<HTMLDivElement>(null);
  const { width, height } = paper();
  const page = choice.kind === "slides" ? deck.size : [width * 96 / 25.4, height * 96 / 25.4];
  const scale = Math.min(ROOM / page[0], ROOM / page[1]);
  const margin = choice.kind === "slides" ? 0 : MARGIN * 96 / 25.4;
  useEffect(() => {
    let stale = false;
    void build(deck, choice, "pdf", 1).then(({ pages }) => { if (!stale) place.current?.replaceChildren(...pages); }, () => undefined);
    return () => { stale = true; };
  }, [deck, choice]);
  return (
    <div className="print-preview" role="img" aria-label={t("print.preview")}>
      <div className="print-paper" style={{ width: page[0] * scale, height: page[1] * scale }}>
        <div ref={place} style={{ width: page[0], height: page[1], padding: margin, transform: `scale(${scale})`, ["--sheet" as string]: `${page[1] - margin * 2}px` }} />
      </div>
    </div>
  );
}
