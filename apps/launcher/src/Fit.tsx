import { useLayoutEffect, useRef, useState } from "react";
import type { Cut } from "./cut";

const context = document.createElement("canvas").getContext("2d")!;

/** A text that is cut to the width it has. CSS leaves a gap after its dots, of up to a letter, when more text follows. */
export function Fit({ text, cut, className = "" }: { text: string; cut: Cut; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const { width } = element.getBoundingClientRect();
      const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(element);
      context.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
      setShown(cut(text, (part) => context.measureText(part).width <= width));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, [text, cut]);
  return <span ref={ref} className={`fit ${className}`}>{shown}</span>;
}
