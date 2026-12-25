import { useEffect, useRef, useState, type PointerEvent } from "react";
import { t } from "@/app/i18n";
import { Button, Dialog, TextField } from "@/ui";
import { backend } from "~/app/backend";
import type { Deck } from "~/app/deck";
import { cropOf, fitted, framingOf, moved, zoomed, type Framing } from "./crop";

/** Pixels of the place of the picture in the dialog, at most. */
const WIDE = 420;
const HIGH = 260;
const near = (one: Framing, two: Framing) => (["x", "y", "w", "h"] as const).every((key) => Math.abs(one[key] - two[key]) < 0.004);

export function PictureDialog({ deck, slide, id, nth, onClose }: { deck: Deck; slide: number; id: number; nth: number; onClose(): void }) {
  // As it was when the dialog opened.
  const [picture] = useState(() => deck.slides.get(slide)?.pictures.find((one) => one.id === id && one.nth === nth));
  const [alt, setAlt] = useState(picture?.alt ?? "");
  const [natural, setNatural] = useState(0);
  const [framing, setFraming] = useState(() => framingOf(picture?.crop ?? [0, 0, 0, 0]));
  const touched = useRef(false);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!picture) onClose(); }, []);
  if (!picture) return null;
  const width = Math.min(WIDE, HIGH * picture.ratio);
  const height = width / picture.ratio;
  const set = (next: Framing) => {
    touched.current = true;
    setFraming(next);
  };
  const whole = natural ? fitted(natural, picture.ratio, true) : framing;
  const full = natural ? fitted(natural, picture.ratio, false) : framing;
  const [least, most] = [Math.min(whole.w, framing.w), Math.max(full.w * 5, framing.w)];
  const level = most > least ? Math.log(framing.w / least) / Math.log(most / least) : 0;
  const zoomTo = (at: number) => set(zoomed(framing, (least * (most / least) ** at) / framing.w));

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const from = { x: event.clientX, y: event.clientY, framing };
    const element = event.currentTarget;
    element.setPointerCapture(event.pointerId);
    const move = (now: globalThis.PointerEvent) => set(moved(from.framing, (now.clientX - from.x) / width, (now.clientY - from.y) / height));
    const end = () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("lostpointercapture", end);
    };
    element.addEventListener("pointermove", move);
    element.addEventListener("lostpointercapture", end);
  };
  const submit = async () => {
    onClose();
    const key = { slide, id, nth };
    const cut = touched.current;
    if (cut && !await deck.edit({ type: "crop", ...key, crop: cropOf(framing) })) return;
    if (alt.trim() !== picture.alt) await deck.edit({ type: "alt", ...key, text: alt.trim() }, cut);
  };
  const source = picture.part ? backend.mediaUrl(deck.id, picture.part) : undefined;
  const style = { left: `${framing.x * 100}%`, top: `${framing.y * 100}%`, width: `${framing.w * 100}%`, height: `${framing.h * 100}%` };
  return (
    <Dialog title={t("pictures.title")} width={500} onClose={onClose} onSubmit={() => void submit()} footer={<><Button onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" type="submit">{t("pictures.apply")}</Button></>}>
      {source && (
        <>
          <div className="crop" data-autofocus="" tabIndex={0} role="group" aria-label={t("pictures.crop")} ref={place} onPointerDown={drag}
            onWheel={(event) => zoomTo(Math.max(0, Math.min(1, level - Math.sign(event.deltaY) * 0.04)))}
            onKeyDown={(event) => {
              const by = event.shiftKey ? 0.1 : 0.01;
              const step = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key];
              if (step) set(moved(framing, step[0], step[1]));
              else if (event.key === "+" || event.key === "-") zoomTo(Math.max(0, Math.min(1, level + (event.key === "+" ? 0.05 : -0.05))));
              else return;
              event.preventDefault();
            }}>
            <div className="crop-place" style={{ width, height }}>
              <img src={source} alt="" draggable={false} style={style} onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setNatural(naturalWidth / naturalHeight || 1)} />
              <div className="crop-in"><img src={source} alt="" draggable={false} style={style} /></div>
            </div>
          </div>
          <div className="crop-tools">
            <Button aria-pressed={near(framing, full)} disabled={!natural} onClick={() => set(full)}>{t("pictures.fill")}</Button>
            <Button aria-pressed={near(framing, whole)} disabled={!natural} onClick={() => set(whole)}>{t("pictures.whole")}</Button>
            <label><span>{t("pictures.zoom")}</span><input type="range" min={0} max={100} step={1} value={Math.round(level * 100)} disabled={!natural} onChange={(event) => zoomTo(Number(event.target.value) / 100)} /></label>
          </div>
        </>
      )}
      <TextField label={t("pictures.alt")} hint={t("pictures.altHint")} rows={2} value={alt} onChange={setAlt} />
    </Dialog>
  );
}
