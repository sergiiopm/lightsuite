/** Where the comments of a slide are, over it, and how many there are in the deck. */
import type { CSSProperties } from "react";
import { t } from "@/app/i18n";
import { useStore } from "@/app/store";
import { prefs, setPrefs } from "~/app/prefs";
import { getDeck, useDeck } from "~/app/session";
import { sameShape, type Deck } from "~/app/deck";
import { execute } from "~/shell/commands";
import { goTo, reading, useKnown, type Placed } from "./remarks";

const EMU = 9525;
/** Pixels of the slide that two marks need not to cover each other. */
const APART = 40;

/** From 0 to 1 of the slide. On the corner of its shape, where the comment says, or at the top. */
export function placesOf(remarks: readonly Placed[], shapes: Deck["shapes"], [w, h]: readonly [number, number]): [number, number][] {
  const taken: [number, number][] = [];
  for (const { shape, at } of remarks) {
    const box = shape && shapes.find((one) => sameShape(one, shape));
    let [x, y] = box ? [(box.x + box.w) / EMU, box.y / EMU] : at ? [at[0] / EMU, at[1] / EMU] : [0, 0];
    [x, y] = [Math.min(Math.max(x, 0), w), Math.min(Math.max(y, 0), h)];
    while (taken.some(([a, b]) => Math.abs(a - x) < APART && Math.abs(b - y) < APART)) y += APART;
    taken.push([x, y]);
  }
  return taken.map(([x, y]) => [x / w, y / h]);
}

export function Marks({ deck }: { deck: Deck }) {
  const all = useKnown(deck);
  const { current, shapes } = useDeck((of) => ({ current: of.current, shapes: of.shapes }), { current: 0, shapes: [] as Deck["shapes"] });
  const chosen = useStore(reading);
  const own = all.filter(({ slide }) => slide === current);
  if (!own.length) return null;
  const places = placesOf(own, shapes, deck.size);
  return (
    <div className="remark-marks">
      {own.map((remark, index) => (
        <button key={remark.key} type="button" className="remark-mark" style={{ "--x": places[index][0], "--y": places[index][1] } as CSSProperties}
          data-active={remark.key === chosen ? "" : undefined} data-done={remark.done || undefined} data-tip={remark.author || undefined}
          aria-label={t("comments.of", { name: remark.author || t("comments.unknown") })}
          onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.preventDefault()}
          onClick={() => { setPrefs({ comments: true }); goTo(deck, remark); }}>
          {1 + remark.answers.length}
        </button>
      ))}
    </div>
  );
}

/** For the status bar. Without comments there is nothing to say. */
export function CommentCount() {
  const deck = getDeck(useDeck(({ key }) => key, ""));
  const count = useKnown(deck).length;
  const open = useStore(prefs, ({ comments }) => comments);
  if (!count) return null;
  return <button type="button" className="status-comments" aria-pressed={open} onMouseDown={(event) => event.preventDefault()} onClick={() => execute("view.comments")}>{t("comments.count", { count })}</button>;
}
