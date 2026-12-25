import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import "@/app/locales/common";
import { getLanguage, t } from "@/app/i18n";
import { IconButton } from "@/ui/Button";

interface FieldProps {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Label at the left of the control instead of above. */
  inline?: boolean;
  className?: string;
}
type Described = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };

/** Label, control and message. The fields below already include it. */
export function Field({ label, hint, error, inline, className = "", children }: FieldProps & { children(props: Described): ReactNode }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={`ui-field ${className}`} data-inline={inline || undefined}>
      {label && <label htmlFor={id}>{label}</label>}
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": error ? true : undefined })}
      {note && <p id={`${id}-note`} className="ui-note" data-error={error ? true : undefined}>{note}</p>}
    </div>
  );
}

export interface TextFieldProps extends FieldProps, Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "className"> {
  value: string;
  onChange(value: string): void;
  /** Grows into a text area with this many lines. */
  rows?: number;
  ref?: Ref<HTMLInputElement>;
}
export function TextField({ label, hint, error, inline, className, value, onChange, rows, ref, ...rest }: TextFieldProps) {
  return (
    <Field {...{ label, hint, error, inline, className }}>
      {(props) => rows
        ? <textarea className="ui-input" rows={rows} value={value} placeholder={rest.placeholder} onChange={(event) => onChange(event.target.value)} {...props} />
        : <input ref={ref} type="text" className="ui-input" autoComplete="off" spellCheck={false} value={value} onChange={(event) => onChange(event.target.value)} {...rest} {...props} />}
    </Field>
  );
}

export interface NumberFieldProps extends FieldProps {
  /** `null` shows the field empty, for example when the selection is mixed. */
  value: number | null;
  /** Called with a valid number inside the limits, when it is committed. */
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
  /** Decimals kept. */
  precision?: number;
  /** e.g. "cm". */
  unit?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Hides the minus and plus buttons. */
  plain?: boolean;
  "aria-label"?: string;
}

/** Reads "2,5" and "2.5", whatever the language. */
export const parseNumber = (text: string): number | null => {
  const value = Number.parseFloat(text.replace(",", "."));
  return Number.isFinite(value) ? value : null;
};

export function NumberField({
  label, hint, error, inline, className, value, onChange, min = -Infinity, max = Infinity, step = 1, precision = 2, unit, placeholder,
  disabled, plain, "aria-label": name,
}: NumberFieldProps) {
  const format = (number: number | null) =>
    number === null ? "" : number.toLocaleString(getLanguage(), { maximumFractionDigits: precision, useGrouping: false });
  const [text, setText] = useState(() => format(value));
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setText(format(value)); }, [value, precision]);

  const commit = (next: number | null) => {
    editing.current = false;
    if (next === null) return setText(format(value));
    const factor = 10 ** precision;
    const clean = Math.min(max, Math.max(min, Math.round(next * factor) / factor));
    setText(format(clean));
    if (clean !== value) onChange(clean);
  };
  const move = (direction: 1 | -1) => commit((parseNumber(text) ?? value ?? Math.max(0, min === -Infinity ? 0 : min)) + direction * step);

  return (
    <Field {...{ label, hint, error, inline, className }}>
      {(props) => (
        <div className="ui-input ui-number" data-disabled={disabled || undefined}>
          <input
            type="text" inputMode="decimal" role="spinbutton" autoComplete="off" value={text} placeholder={placeholder} disabled={disabled}
            aria-label={name} aria-valuenow={value ?? undefined}
            onChange={(event) => {
              editing.current = true;
              setText(event.target.value);
            }}
            onFocus={(event) => event.target.select()}
            onBlur={() => { if (editing.current) commit(parseNumber(text)); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                move(event.key === "ArrowUp" ? 1 : -1);
              } else if (event.key === "Enter") commit(parseNumber(text));
            }}
            {...props}
          />
          {unit && <span className="ui-unit">{unit}</span>}
          {!plain && (
            <>
              <IconButton icon="minus" label={t("common.decrease")} tabIndex={-1} disabled={disabled || (value ?? 0) <= min} onClick={() => move(-1)} />
              <IconButton icon="plus" label={t("common.increase")} tabIndex={-1} disabled={disabled || (value ?? 0) >= max} onClick={() => move(1)} />
            </>
          )}
        </div>
      )}
    </Field>
  );
}

export interface SelectOption<T extends string> { value: T; label: string; disabled?: boolean }
export interface SelectProps<T extends string> extends FieldProps {
  /** `null` when the selection is mixed. */
  value: T | null;
  options: readonly SelectOption<T>[];
  onChange(value: T): void;
  disabled?: boolean;
  "aria-label"?: string;
}
export function Select<T extends string>({ label, hint, error, inline, className, value, options, onChange, disabled, "aria-label": name }: SelectProps<T>) {
  return (
    <Field {...{ label, hint, error, inline, className }}>
      {(props) => (
        <select className="ui-input ui-select" value={value ?? ""} disabled={disabled} aria-label={name} onChange={(event) => onChange(event.target.value as T)} {...props}>
          {value === null && <option value="" hidden>{t("common.mixed")}</option>}
          {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
        </select>
      )}
    </Field>
  );
}

export interface CheckboxProps {
  checked: boolean | "mixed";
  onChange(checked: boolean): void;
  disabled?: boolean;
  children: ReactNode;
}
export function Checkbox({ checked, onChange, disabled, children }: CheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current!.indeterminate = checked === "mixed"; }, [checked]);
  return (
    <label className="ui-check">
      <input ref={ref} type="checkbox" checked={checked === true} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  );
}
