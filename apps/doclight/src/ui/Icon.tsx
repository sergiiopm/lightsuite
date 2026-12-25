import { ICONS, type IconName, type IconShape } from "@/ui/icons";

export function Icon({ name }: { name: IconName }) {
  const shape: IconShape = ICONS[name];
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      {shape.h && <path className="icon-hair" d={shape.h} />}
      {shape.s && <path className="icon-ink" d={shape.s} />}
      {shape.k && <path className="icon-stroke" d={shape.k} />}
    </svg>
  );
}

/** Small solid triangle for buttons that open a menu. */
export function Caret() {
  return <svg className="caret" viewBox="0 0 7 4" aria-hidden="true"><path d="M0 0H7L3.5 4Z" /></svg>;
}
