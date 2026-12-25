import type { IconShape } from "@/ui/icons";
import { FEATURE_ICONS, type FeatureIconName } from "../icons";

export function FeatureIcon({ name }: { name: FeatureIconName }) {
  const shape: IconShape = FEATURE_ICONS[name];
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      {shape.h && <path className="icon-hair" d={shape.h} />}
      {shape.s && <path className="icon-ink" d={shape.s} />}
      {shape.k && <path className="icon-stroke" d={shape.k} />}
    </svg>
  );
}
