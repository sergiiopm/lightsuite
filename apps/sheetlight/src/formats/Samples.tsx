import { useEffect, useRef, type CSSProperties } from "react";
import { t } from "@/app/i18n";
import type { FormatKind, FormatLook, IconSetName } from "@/engine/contract";
import { drawIcon } from "@/grid/render/marks";
import { iconCount } from "./model";

const WIDTHS = { thin: 1, hair: 1, dotted: 1, dashed: 1, medium: 2, thick: 3, double: 3 } as const;

/** A cell with a format. What the format does not say is that of the sheet. */
export function lookStyle({ fill, color, bold, italic, underline, strike, border }: FormatLook): CSSProperties {
  return {
    background: fill, color, fontWeight: bold ? 700 : undefined, fontStyle: italic ? "italic" : undefined,
    textDecorationLine: [underline && "underline", strike && "line-through"].filter(Boolean).join(" ") || undefined,
    boxShadow: border && `inset 0 0 0 ${WIDTHS[border.style]}px ${border.color}`,
  };
}

/** Icons of a set, the highest first, as the sheet draws them. */
export function Icons({ set, only, size = 14 }: { set: IconSetName; only?: number; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = only === undefined ? Array.from({ length: iconCount(set) }, (_, i) => iconCount(set) - 1 - i) : [only];
  const width = shown.length * (size + 2) - 2;
  useEffect(() => {
    const draw = () => {
      const element = canvas.current!;
      const scale = window.devicePixelRatio;
      element.width = Math.round(width * scale);
      element.height = Math.round(size * scale);
      const ctx = element.getContext("2d");
      if (!ctx) return;
      shown.forEach((index, at) => drawIcon(ctx, { set, index, hideValue: false }, Math.round(at * (size + 2) * scale), 0, Math.round(size * scale), document.documentElement.dataset.theme === "dark"));
    };
    draw();
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => theme.disconnect();
  });
  return <canvas ref={canvas} className="format-icons" style={{ width, height: size }} aria-hidden="true" />;
}

/** What a rule does, in a small cell. */
export function Sample({ kind, look }: { kind: FormatKind; look: FormatLook }) {
  if (kind.type === "scale") return <i className="format-sample" style={{ background: `linear-gradient(90deg, ${kind.stops.map((stop) => stop.color).join(", ")})` }} />;
  if (kind.type === "bar") {
    return (
      <i className="format-sample">
        <i className="format-bar" style={{ background: kind.gradient ? `linear-gradient(90deg, ${kind.color}, color-mix(in srgb, ${kind.color} 15%, #fff))` : kind.color, boxShadow: kind.border ? `inset 0 0 0 1px ${kind.color}` : undefined }} />
      </i>
    );
  }
  if (kind.type === "icons") return <i className="format-sample format-sample-icons"><Icons set={kind.set} size={iconCount(kind.set) > 3 ? 10 : 12} /></i>;
  return <i className="format-sample" style={lookStyle(look)} aria-hidden="true">{t("formats.sample")}</i>;
}
