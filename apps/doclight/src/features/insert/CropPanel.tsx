import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { t } from "@/app/i18n";
import type { PanelProps } from "@/app/panels";
import { getContext, run, setObject, type ImageAttrs } from "@/editor/core";
import { Button, Select } from "@/ui";
import { getFeatureHost } from "../host";
import { cropAttrs, dragCrop, fitRatio, moveCrop, type CropBox, type Handle } from "./crop";
import "./insert.css";
import "./messages";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const RATIOS = ["free", "original", "1:1", "4:3", "3:2", "16:9", "3:4", "9:16"] as const;
type Ratio = (typeof RATIOS)[number];
const percent = (value: number) => `${value * 100}%`;

/** Crops right on the page. Enter keeps the frame, Escape leaves the image as it was. */
export default function CropPanel({ editor, close }: PanelProps) {
  const [image] = useState(() => {
    const { object } = getContext(editor.state);
    if (object?.node.type.name !== "image") return null;
    const attrs = object.node.attrs as ImageAttrs;
    const { l = 0, t: top = 0, r = 0, b = 0 } = attrs.crop ?? {};
    const box: CropBox = { l: l / 100000, t: top / 100000, r: r / 100000, b: b / 100000 };
    return { pos: object.pos, attrs, box, full: { width: attrs.width / (1 - box.l - box.r), height: attrs.height / (1 - box.t - box.b) } };
  });
  const [box, setBox] = useState<CropBox>(image?.box ?? { l: 0, t: 0, r: 0, b: 0 });
  const [ratio, setRatio] = useState<Ratio>("free");
  const [url, setUrl] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; box: CropBox; handle: Handle | null } | null>(null);
  const angle = ((image?.attrs.rotation ?? 0) * Math.PI) / 180;

  // In fractions of the picture, which is what the frame is measured in.
  const limit = !image || ratio === "free" ? null
    : ratio === "original" ? 1 : (Number(ratio.split(":")[0]) / Number(ratio.split(":")[1])) * (image.full.height / image.full.width);

  useEffect(() => {
    if (!image) return close();
    void Promise.resolve(getFeatureHost().mediaUrl(editor, image.attrs.mediaId ?? "")).then(setUrl);
    frame.current?.focus();
    const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => { if (transaction.docChanged) close(); };
    editor.on("transaction", changed);
    return () => void editor.off("transaction", changed);
  }, []);
  // The page may scroll under the frame.
  useLayoutEffect(() => {
    if (!image) return;
    const place = () => {
      const node = editor.view.nodeDOM(image.pos) as HTMLElement | null;
      if (!node || !layer.current || !bar.current) return;
      const at = node.getBoundingClientRect();
      const width = at.width / (1 - image.box.l - image.box.r);
      const height = at.height / (1 - image.box.t - image.box.b);
      const left = at.left - width * image.box.l;
      const top = at.top - height * image.box.t;
      Object.assign(layer.current.style, {
        left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
        transformOrigin: `${at.left - left + at.width / 2}px ${at.top - top + at.height / 2}px`,
      });
      const { offsetWidth, offsetHeight } = bar.current;
      const below = top + height + 12;
      bar.current.style.left = `${Math.max(8, Math.min(innerWidth - offsetWidth - 8, left + (width - offsetWidth) / 2))}px`;
      bar.current.style.top = `${below + offsetHeight > innerHeight - 8 ? Math.max(8, Math.min(innerHeight - offsetHeight - 8, top - offsetHeight - 12)) : below}px`;
    };
    place();
    // The picture itself is drawn whole by the layer above.
    const node = editor.view.nodeDOM(image.pos) as HTMLElement | null;
    if (node) node.style.opacity = "0";
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      if (node) node.style.opacity = "";
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, []);
  if (!image) return null;

  const apply = () => {
    run(editor, setObject(cropAttrs(image.full, box)));
    close();
  };
  const down = (event: PointerEvent<HTMLElement>, handle: Handle | null) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    start.current = { x: event.clientX, y: event.clientY, box, handle };
  };
  const change = (from: CropBox, handle: Handle | null, dx: number, dy: number) => setBox(handle ? dragCrop(from, handle, dx, dy, limit) : moveCrop(from, dx, dy));
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = start.current;
    if (!from) return;
    const [x, y] = [event.clientX - from.x, event.clientY - from.y];
    const { offsetWidth, offsetHeight } = layer.current!;
    change(from.box, from.handle, (x * Math.cos(angle) + y * Math.sin(angle)) / offsetWidth, (y * Math.cos(angle) - x * Math.sin(angle)) / offsetHeight);
  };
  const up = () => { start.current = null; };
  const drag = (handle: Handle | null) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => down(event, handle), onPointerMove: move, onPointerUp: up, onPointerCancel: up,
    onKeyDown: (event: React.KeyboardEvent) => {
      const step = event.shiftKey ? 0.05 : 0.005;
      const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!by) return;
      event.preventDefault();
      event.stopPropagation();
      change(box, handle, by[0], by[1]);
    },
  });
  const spot = (handle: Handle): CSSProperties => ({
    left: handle.includes("w") ? 0 : handle.includes("e") ? "100%" : "50%", top: handle.includes("n") ? 0 : handle.includes("s") ? "100%" : "50%",
    cursor: `${{ n: "ns", s: "ns", e: "ew", w: "ew", nw: "nwse", se: "nwse", ne: "nesw", sw: "nesw" }[handle]}-resize`,
  });
  return createPortal(
    <div role="dialog" aria-label={t("insert.crop.title")}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") close();
        else if (event.key === "Enter" && !(event.target as Element).closest(".fx-crop-bar")) apply();
        else return;
        event.preventDefault();
      }}>
      <div className="fx-crop" ref={layer} style={{ transform: angle ? `rotate(${image.attrs.rotation}deg)` : undefined }}>
        {url && <img className="fx-crop-image" src={url} alt="" draggable={false} />}
        <div className="fx-crop-shade" style={{ inset: 0, bottom: "auto", height: percent(box.t) }} />
        <div className="fx-crop-shade" style={{ inset: 0, top: "auto", height: percent(box.b) }} />
        <div className="fx-crop-shade" style={{ top: percent(box.t), bottom: percent(box.b), left: 0, width: percent(box.l) }} />
        <div className="fx-crop-shade" style={{ top: percent(box.t), bottom: percent(box.b), right: 0, width: percent(box.r) }} />
        <div className="fx-crop-frame" ref={frame} tabIndex={0} role="group" aria-label={t("insert.crop.title")}
          style={{ left: percent(box.l), right: percent(box.r), top: percent(box.t), bottom: percent(box.b) }} {...drag(null)}>
          {HANDLES.map((handle) => <button key={handle} type="button" aria-label={t(`insert.crop.${handle}`)} style={spot(handle)} {...drag(handle)} />)}
        </div>
      </div>
      <div className="fx-crop-bar" ref={bar}>
        <Select aria-label={t("insert.crop.ratio")} value={ratio}
          options={RATIOS.map((value) => ({ value, label: value === "free" ? t("insert.crop.free") : value === "original" ? t("insert.crop.original") : value === "1:1" ? t("insert.crop.square") : value }))}
          onChange={(value) => {
            setRatio(value);
            if (value === "free") return;
            const [w, h] = value.split(":").map(Number);
            setBox(fitRatio(box, value === "original" ? 1 : (w / h) * (image.full.height / image.full.width)));
          }} />
        <Button onClick={() => { setRatio("free"); setBox({ l: 0, t: 0, r: 0, b: 0 }); }}>{t("common.reset")}</Button>
        <Button onClick={close}>{t("common.cancel")}</Button>
        <Button variant="primary" onClick={apply}>{t("insert.object.crop")}</Button>
      </div>
    </div>, document.body);
}
