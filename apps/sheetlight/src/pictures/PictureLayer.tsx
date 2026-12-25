import { useEffect } from "react";
import type { PictureSpec, WorkbookEngine } from "@/engine/contract";
import type { DocumentId, SheetId } from "@/engine/types";
import type { GridHandle } from "@/grid/api";
import { frameOf, imageIn, pictureBox, typeOf } from "./look";

interface Shown {
  spec: PictureSpec;
  readonly frame: HTMLDivElement;
}

/**
 * The pictures of a sheet, over its cells and under its charts. They are only seen: the pointer goes
 * through them, and saving leaves them as they are in the file.
 */
export function PictureLayer({ engine, doc, sheet, grid }: { engine: WorkbookEngine; doc: DocumentId; sheet: SheetId; grid: GridHandle | null }) {
  useEffect(() => {
    if (!grid) return;
    const host = grid.getOverlayHost();
    const layer = document.createElement("div");
    layer.className = "sl-pictures";
    layer.style.cssText = "position:absolute;inset:0;pointer-events:none";
    host.prepend(layer);
    // By part: the same picture may be in several places.
    const addresses = new Map<string, Promise<string | null>>();
    let shown: Shown[] = [];
    let round = 0;
    let gone = false;

    const address = (part: string) => {
      const made = engine.getPicture(doc, part).then((data) => {
        const type = typeOf(new Uint8Array(data));
        return type && !gone ? URL.createObjectURL(new Blob([data], { type })) : null;
      }).catch(() => null);
      addresses.set(part, made);
      return made;
    };

    const place = () => {
      for (const { spec, frame } of shown) {
        const box = pictureBox(grid, spec);
        const out = box.w < 0.5 || box.h < 0.5 || box.x > host.clientWidth || box.y > host.clientHeight || box.x + box.w < 0 || box.y + box.h < 0;
        // Turned, its corners go outside of its box.
        frame.style.display = out && spec.rotation % 180 === 0 ? "none" : "block";
        const at = frameOf(box, spec);
        frame.style.width = `${at.w}px`;
        frame.style.height = `${at.h}px`;
        frame.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) rotate(${spec.rotation}deg) scale(${spec.flip[0] ? -1 : 1}, ${spec.flip[1] ? -1 : 1})`;
      }
    };

    const make = (spec: PictureSpec): Shown => {
      const frame = document.createElement("div");
      frame.style.cssText = "position:absolute;left:0;top:0;overflow:hidden";
      const image = document.createElement("img");
      const inside = imageIn(spec.crop);
      image.alt = spec.description;
      image.draggable = false;
      image.style.cssText = `position:absolute;max-width:none;left:${inside.x * 100}%;top:${inside.y * 100}%;width:${inside.w * 100}%;height:${inside.h * 100}%`;
      frame.append(image);
      void (addresses.get(spec.part) ?? address(spec.part)).then((url) => {
        if (url && !gone) image.src = url;
        else frame.remove();
      });
      return { spec, frame };
    };

    const load = async () => {
      const mine = ++round;
      const list = await engine.getPictures(doc, sheet).catch(() => null);
      if (!list || gone || mine !== round) return;
      const same = list.length === shown.length && list.every((spec, i) => spec.part === shown[i].spec.part && String(spec.crop) === String(shown[i].spec.crop));
      if (same) shown.forEach((item, i) => { item.spec = list[i]; });
      else {
        shown = list.map(make);
        layer.replaceChildren(...shown.map((item) => item.frame));
      }
      place();
    };

    const stops = [
      grid.subscribeViewport(place),
      engine.subscribe((event) => {
        if (event.doc !== doc) return;
        if (event.type === "structure" || (event.type === "charts" && event.sheet === sheet)) void load();
        // Once the grid has the new sizes.
        else if (event.type === "sheetInfo" && event.sheet === sheet) requestAnimationFrame(() => { if (!gone) place(); });
      }),
    ];
    void load();
    return () => {
      gone = true;
      stops.forEach((stop) => stop());
      layer.remove();
      for (const made of addresses.values()) void made.then((url) => { if (url) URL.revokeObjectURL(url); });
    };
  }, [engine, doc, sheet, grid]);
  return null;
}
