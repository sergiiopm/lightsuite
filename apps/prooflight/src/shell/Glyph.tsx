import { ICONS, type GlyphName } from "./icons";

export function Glyph({ name }: { name: GlyphName }) {
  const shape: { h?: string; s?: string; k?: string } = ICONS[name];
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      {shape.h && <path className="icon-hair" d={shape.h} />}
      {shape.s && <path className="icon-ink" d={shape.s} />}
      {shape.k && <path className="icon-stroke" d={shape.k} />}
    </svg>
  );
}

/** The Prooflight mark, drawn for small sizes. Sources in packages/brand. */
export function Mark({ size = 20 }: { size?: number }) {
  const path = size > 24 ? "M9 4H34.4L29.84 15H20V60L14.5 54.5 9 60ZM37 4 55 22V46H22.6V35H44V26.56L32.44 15Z" : "M12 4H32L27.5 16H24V60L18 54 12 60ZM36 4 52 20V48H28V36H40V25L31 16Z";
  return <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true"><path fill="#c2189b" d={path} /></svg>;
}
