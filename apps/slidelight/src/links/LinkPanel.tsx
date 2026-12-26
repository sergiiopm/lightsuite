/** Address and text of a link, or the slide it goes to. After Doclight's LinkPanel. */
import { useLayoutEffect, useRef, useState } from "react";
import { t, useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { ListBox } from "@/features/shared/ListBox";
import { Button, Popover, TextField } from "@/ui";
import type { Deck } from "~/app/deck";
import { linkAt, setLink } from "~/script/commands";
import { jumpOf, linking, slideName, toHref, UNSAFE } from "./links";
import "@/features/insert/insert.css";

export function LinkPanel() {
  useLanguage();
  const deck = useStore(linking);
  return deck && <Panel key={deck.key} deck={deck} />;
}

function Panel({ deck }: { deck: Deck }) {
  const { view } = deck.script!;
  const [initial] = useState(() => {
    const { state } = view;
    const link = linkAt(state);
    const { from, to } = link ?? state.selection;
    const start = view.coordsAtPos(from);
    const end = view.coordsAtPos(to);
    return {
      link, text: state.doc.textBetween(from, to, " ", " "), single: state.doc.resolve(from).sameParent(state.doc.resolve(to)),
      box: new DOMRect(start.left, start.top, 0, Math.max(start.bottom, end.top === start.top ? end.bottom : start.bottom) - start.top),
    };
  });
  const jump = initial.link ? jumpOf(initial.link.href) : null;
  const [text, setText] = useState(initial.text);
  const [target, setTarget] = useState(initial.link && jump === null ? initial.link.href : "");
  const [place, setPlace] = useState<string | null>(jump === null ? null : String(jump));
  const anchor = useRef({ getBoundingClientRect: () => initial.box } as Element);
  const field = useRef<HTMLInputElement>(null);
  // The address is what is always missing; the text is usually right.
  useLayoutEffect(() => field.current!.select(), []);
  const close = () => linking.set(null);
  const href = toHref(target);
  const unsafe = UNSAFE.test(target);
  const words = target.trim().toLocaleLowerCase();
  const slides = deck.order.map((id) => ({ id: String(id), label: slideName(deck, id) }));
  const shown = href ? [] : slides.filter(({ id, label }) => !words || id === place || label.toLocaleLowerCase().includes(words));
  // The only one with that name is the one that is meant.
  const chosen = place ?? (words && shown.length === 1 ? shown[0].id : null);
  const goal = chosen ? `#${chosen}` : href;

  const apply = () => {
    if (!goal || unsafe) return;
    const written = initial.single && text.trim() ? text : undefined;
    const name = chosen ? slides.find(({ id }) => id === chosen)?.label : target.trim();
    close();
    deck.script!.run(setLink(goal, written ?? (initial.text ? undefined : name)));
  };
  return (
    <Popover open onClose={close} anchor={anchor} label={t("links.title")} autoFocus className="fx-link">
      <form onSubmit={(event) => { event.preventDefault(); apply(); }}>
        {initial.single && <TextField label={t("links.text")} value={text} onChange={setText} />}
        <TextField label={t("links.target")} value={target} placeholder={t("links.placeholder")} ref={field} data-autofocus error={unsafe ? t("links.unsafe") : undefined}
          onChange={(value) => { setTarget(value); setPlace(null); }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" || !shown.length) return;
            event.preventDefault();
            event.currentTarget.form!.querySelector<HTMLElement>('[role="option"][tabindex="0"]')?.focus();
            if (!place) setPlace(shown[0].id);
          }} />
        {shown.length > 0 && (
          <div onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); apply(); } }}>
            <ListBox label={t("links.here")} height={Math.min(168, shown.length * 32 + 10)} value={chosen} onAccept={apply} onChange={setPlace} items={shown} />
          </div>
        )}
        <div className="fx-actions">
          {initial.link && <Button onClick={() => { close(); deck.script!.run(setLink(null)); }}>{t("links.remove")}</Button>}
          <span className="fx-split" />
          <Button variant="primary" type="submit" disabled={!goal || unsafe}>{t(initial.link ? "common.save" : "common.insert")}</Button>
        </div>
      </form>
    </Popover>
  );
}
