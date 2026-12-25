import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import "./controls.css";

export interface ListBoxItem { id: string; label: ReactNode; style?: CSSProperties }
/** One choice from a long list. The arrows move and choose. */
export function ListBox({ items, value, onChange, onAccept, label, height, empty }: {
  items: readonly ListBoxItem[]; value: string | null; onChange(id: string): void; onAccept?(id: string): void; label: string; height: number; empty?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current!.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [value]);
  const focusable = items.some((item) => item.id === value) ? value : items[0]?.id;
  return (
    <div className="fx-list" role="listbox" aria-label={label} ref={ref} style={{ height }}
      onKeyDown={(event) => {
        const at = items.findIndex((item) => item.id === focusable);
        const next = event.key === "ArrowDown" ? at + 1 : event.key === "ArrowUp" ? at - 1 : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
        if (!items[next]) return;
        event.preventDefault();
        onChange(items[next].id);
        (ref.current!.children[next] as HTMLElement).focus();
      }}>
      {items.length === 0 && empty && <p className="fx-empty">{empty}</p>}
      {items.map((item) => (
        <button key={item.id} type="button" role="option" aria-selected={item.id === value} tabIndex={item.id === focusable ? 0 : -1} style={item.style}
          onClick={() => onChange(item.id)} onDoubleClick={() => onAccept?.(item.id)}>{item.label}</button>
      ))}
    </div>
  );
}
