import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useStore } from "@/app/store";
import { seen, zoom } from "./zoom";

/** What the slide is seen through. When it is bigger than its place, it moves inside. */
export function View({ width, children }: { width: number; children: ReactNode }) {
  const view = useRef<HTMLDivElement>(null);
  const { level, hold } = useStore(zoom);
  useLayoutEffect(() => {
    const slide = view.current!.querySelector(".live .slide")?.getBoundingClientRect();
    if (hold && slide) view.current!.scrollBy({ left: slide.x + hold.x * slide.width - hold.left, top: slide.y + hold.y * slide.height - hold.top, behavior: "instant" });
  }, [level, hold]);
  useEffect(() => {
    const watch = new ResizeObserver(([{ contentRect }]) => { if (contentRect.width) seen.set(contentRect.width / width); });
    watch.observe(view.current!.querySelector(".show-live")!);
    return () => watch.disconnect();
  }, [width]);
  return <div className="show-view" ref={view} style={level === null ? undefined : { "--wide": `${Math.round(level * width)}px` } as CSSProperties}>{children}</div>;
}
