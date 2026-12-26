import { useRef, type PointerEvent } from "react";

interface Drag { id: string; from: number; to: number; x: number; boxes: DOMRect[]; items: HTMLElement[]; moving: boolean }

/**
 * Reorders a row of tabs with the pointer: the tab follows it one to one and the others
 * make room. Used by the workbooks and by the sheets.
 */
export function useReorder(onMove: (id: string, to: number) => void) {
  const drag = useRef<Drag | null>(null);
  const clear = () => {
    for (const item of drag.current?.items ?? []) {
      item.style.transform = "";
      item.style.transition = "";
      item.toggleAttribute("data-dragging", false);
    }
    drag.current = null;
  };
  return {
    onPointerDown(event: PointerEvent<HTMLElement>, id: string) {
      if (event.button !== 0 || (event.target as Element).closest("button,input")) return;
      const items = [...event.currentTarget.parentElement!.querySelectorAll<HTMLElement>("[role=tab]")];
      const from = items.indexOf(event.currentTarget);
      drag.current = { id, from, to: from, x: event.clientX, boxes: items.map((item) => item.getBoundingClientRect()), items, moving: false };
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const now = drag.current;
      if (!now) return;
      const { boxes, from, items } = now;
      if (!now.moving) {
        if (Math.abs(event.clientX - now.x) < 5 || items.length < 2) return;
        now.moving = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.toggleAttribute("data-dragging", true);
      }
      const box = boxes[from];
      const dx = Math.max(boxes[0].left - box.left, Math.min(boxes.at(-1)!.right - box.right, event.clientX - now.x));
      const middle = (other: DOMRect) => other.left + other.width / 2;
      // By the edge that goes ahead: by the center, a wide tab at the limit would never pass a narrow one.
      const before = boxes.findIndex((other, index) => index < from && box.left + dx < middle(other));
      const after = boxes.findLastIndex((other, index) => index > from && box.right + dx > middle(other));
      now.to = before >= 0 ? before : after >= 0 ? after : from;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      items.forEach((item, index) => {
        if (index === from) {
          item.style.transform = `translateX(${dx}px)`;
          return;
        }
        const shift = index > from && index <= now.to ? -box.width : index < from && index >= now.to ? box.width : 0;
        item.style.transition = still ? "" : "transform 160ms cubic-bezier(.77, 0, .175, 1)";
        item.style.transform = shift ? `translateX(${shift}px)` : "";
      });
    },
    onPointerUp() {
      const now = drag.current;
      clear();
      if (now?.moving && now.to !== now.from) onMove(now.id, now.to);
    },
    onPointerCancel: clear,
  };
}
export type Reorder = ReturnType<typeof useReorder>;
