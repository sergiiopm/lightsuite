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

/** The Slidelight mark. Sources in packages/brand. */
export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path fill="#f4511e" fillRule="evenodd" d="M3 21.6H47.4V57H3ZM14 32.6V46H36.4V32.6ZM16.6 8H61V43.4H50V19H16.6Z" />
    </svg>
  );
}
