import type { ButtonHTMLAttributes, Ref } from "react";
import { Caret } from "@/ui";

/** Button that shows the current value of a list. */
export function PickerButton({ label, text, mixed, className = "", ...rest }: {
  label: string; text: string; mixed?: boolean; ref?: Ref<HTMLButtonElement>;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button" className={`ui-tool picker ${className}`} data-mixed={mixed || undefined} aria-label={`${label}, ${text}`} data-tip={text.length > 14 ? `${label}, ${text}` : label}
      onMouseDown={(event) => event.preventDefault()} {...rest}
    >
      <span>{text}</span>
      <Caret />
    </button>
  );
}
