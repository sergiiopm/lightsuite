/** The marks as they are in packages/brand: up to 24 px, those drawn for that size. */
import type { Id } from "./model";

const files = import.meta.glob<string>("../../../packages/brand/marks/*.svg", { eager: true, query: "?url", import: "default" });

export function Mark({ of, size }: { of: Id | "lightsuite"; size: number }) {
  const file = files[`../../../packages/brand/marks/${of}${size <= 24 ? "-small" : ""}.svg`];
  return <img className="app-mark" src={file} width={size} height={size} alt="" draggable={false} />;
}
