/** The presentation: the slide covers the screen, and nothing moves between one and the next. */
import { useEffect, useRef, useState } from "react";
import { t } from "@/app/i18n";
import { createStore, useStore } from "@/app/store";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { getDeck } from "~/app/session";
import { Picture } from "~/stage/drawing";

export const presenting = createStore<{ key: string; from: number | null } | null>(null);

/** Hidden slides are passed over, but the one it starts from is shown even so. */
export function present(deck: Deck, from: number | null): void {
  deck.commit();
  presenting.set({ key: deck.key, from });
}

export function Present() {
  const now = useStore(presenting);
  const deck = now && getDeck(now.key);
  return deck ? <Showing deck={deck} from={now.from} /> : null;
}

function Showing({ deck, from }: { deck: Deck; from: number | null }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const picture = useRef<Picture | null>(null);
  const [order] = useState(() => deck.order.filter((id) => id === from || !deck.slides.get(id)?.hidden));
  const [at, setAt] = useState(() => (from === null ? 0 : order.indexOf(from)));
  const ended = at >= order.length;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const made = new Picture(deck.size);
    picture.current = made;
    place.current!.append(made.host);
    void backend.fullscreen(true).catch(() => undefined);
    let hide = 0;
    const seen = () => {
      element.dataset.pointer = "";
      clearTimeout(hide);
      hide = window.setTimeout(() => delete element.dataset.pointer, 2000);
    };
    element.addEventListener("pointermove", seen);
    return () => {
      clearTimeout(hide);
      made.destroy();
      element.close();
      void backend.fullscreen(false).catch(() => undefined);
      deck.focus();
    };
  }, [deck]);

  useEffect(() => {
    if (ended) return;
    let stale = false;
    void deck.draw(order[at]).then((html) => {
      if (stale) return;
      picture.current?.set(html);
      dialog.current!.dataset.at = String(at + 1);
      // The next one waits ready.
      if (order[at + 1] !== undefined) void deck.draw(order[at + 1]).catch(() => undefined);
    }, () => { if (!stale) picture.current?.set(""); });
    return () => { stale = true; };
  }, [deck, order, at, ended]);

  const leave = () => {
    const id = order[Math.min(at, order.length - 1)];
    presenting.set(null);
    if (id !== undefined) deck.go(id);
  };
  const step = (by: number) => {
    if (at + by > order.length) leave();
    else setAt(Math.max(0, at + by));
  };
  return (
    <dialog ref={dialog} className="present" aria-label={t("app.present")} onCancel={(event) => { event.preventDefault(); leave(); }}
      onClick={() => step(1)} onContextMenu={(event) => { event.preventDefault(); step(-1); }}
      onKeyDown={(event) => {
        event.stopPropagation();
        const { key } = event;
        if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n", "N"].includes(key)) step(1);
        else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p", "P"].includes(key)) step(-1);
        else if (key === "Home") setAt(0);
        else if (key === "End") setAt(Math.max(0, order.length - 1));
        else if (key === "Escape") leave();
        else if (key !== "F5") return;
        event.preventDefault();
      }}>
      <div ref={place} className="present-slide" hidden={ended} style={{ ["--ratio" as string]: deck.size[0] / deck.size[1] }} />
      {ended && <div className="present-end"><p>{t("stage.end")}</p><p>{t("stage.ended")}</p></div>}
      <div className="ui-hidden" aria-live="polite">{ended ? "" : t("app.slide", { at: deck.order.indexOf(order[at]) + 1, total: deck.order.length })}</div>
    </dialog>
  );
}
