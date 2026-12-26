import type { ReactNode } from "react";
import { t } from "@/app/i18n";
import { Button } from "@/ui";

export interface CloseProps { onClose(): void }

export function OkCancel({ onClose, ok, disabled, danger }: CloseProps & { ok?: string; disabled?: boolean; danger?: boolean }) {
  return (
    <>
      <Button onClick={onClose}>{t("common.cancel")}</Button>
      <Button type="submit" variant={danger ? "danger" : "primary"} disabled={disabled}>{ok ?? t("common.ok")}</Button>
    </>
  );
}

/** One of a few. The arrows move inside, as in any group of radio buttons. */
export function Radios<T extends string>({ label, value, options, onChange, inline }: {
  label: string; value: T; options: readonly { value: T; label: string }[]; onChange(value: T): void; inline?: boolean;
}) {
  return (
    <div className="radios" role="radiogroup" aria-label={label} data-inline={inline || undefined}>
      {options.map((option) => (
        <label key={option.value} className="ui-check radio">
          <input type="radio" name={label} value={option.value} checked={option.value === value} data-autofocus={option.value === value ? "" : undefined} onChange={() => onChange(option.value)} />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

/** A list to choose one from, always in sight. */
export function Choices({ label, value, options, onChange, className = "" }: {
  label: string; value: string; options: readonly { value: string; label: ReactNode; red?: boolean }[]; onChange(value: string): void; className?: string;
}) {
  return (
    <div className={`choices ${className}`} role="listbox" aria-label={label} onKeyDown={(event) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=option]")];
      const next = items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length];
      next.focus();
      next.click();
    }}>
      {options.map((option, index) => (
        <button key={option.value} type="button" role="option" className="ui-item" data-red={option.red || undefined} aria-selected={option.value === value}
          tabIndex={option.value === value || (index === 0 && !options.some((other) => other.value === value)) ? 0 : -1} onClick={() => onChange(option.value)}>
          <span className="ui-item-text">{option.label}</span>
        </button>
      ))}
    </div>
  );
}
