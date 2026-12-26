/** The panel of comments, after the notes at the margin of Doclight. */
import { useEffect, useRef } from "react";
import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import type { Remark } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { useDeck } from "~/app/session";
import { goTo, reading, shortDate, type Placed } from "./remarks";

function Said({ remark }: { remark: Remark }) {
  const when = shortDate(remark.when, t("comments.yesterday"));
  return (
    <div className="remark-said">
      <div className="remark-head"><b>{remark.author || t("comments.unknown")}</b>{when && <time dateTime={remark.when}>{when}</time>}</div>
      <p>{remark.text}</p>
    </div>
  );
}

export function Comments({ deck, remarks }: { deck: Deck; remarks: readonly Placed[] }) {
  useLanguage();
  const list = useRef<HTMLElement>(null);
  const { current, order } = useDeck((of) => ({ current: of.current, order: of.order }), { current: 0, order: [] as number[] });
  const chosen = useStore(reading);
  const slides = order.filter((id) => remarks.some(({ slide }) => slide === id));
  // What is read stays in sight, at once: one comes here from somewhere else.
  useEffect(() => { list.current!.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" }); }, [chosen]);
  useEffect(() => { list.current!.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [current]);
  return (
    <section className="remarks" aria-label={t("comments.panel")} ref={list}>
      {slides.map((id) => (
        <div key={id} role="group" aria-label={t("app.slideName", { at: order.indexOf(id) + 1 })} aria-current={id === current || undefined}>
          <h2>{t("app.slideName", { at: order.indexOf(id) + 1 })}</h2>
          {remarks.filter(({ slide }) => slide === id).map((remark) => (
            <article key={remark.key} className="remark" tabIndex={0} data-active={remark.key === chosen && id === current ? "" : undefined} data-done={remark.done || undefined}
              onClick={() => { if (getSelection()?.type !== "Range") goTo(deck, remark); }}
              onKeyDown={(event) => { if (event.key === "Enter") goTo(deck, remark); else if (event.key === "Escape") deck.focus(); }}>
              <Said remark={remark} />
              {remark.answers.map((answer, index) => <Said key={index} remark={answer} />)}
              {remark.done && <p className="remark-done">{t("comments.done")}</p>}
            </article>
          ))}
        </div>
      ))}
    </section>
  );
}
