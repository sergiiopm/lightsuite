import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Caret, Icon } from "@/ui/Icon";
import type { IconName } from "@/ui/icons";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** `primary`: the main action of a dialog. `danger`: loses work. `plain`: everything else. */
  variant?: "plain" | "primary" | "danger";
  icon?: IconName;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ variant = "plain", icon, className = "", children, ...rest }: ButtonProps) {
  return (
    <button type="button" className={`ui-button ${className}`} data-variant={variant} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-pressed"> {
  /** Accessible name and tooltip. */
  label: string;
  icon?: IconName;
  /** Already localized, see `formatShortcut`. */
  shortcut?: string;
  /** Leave undefined when the button is not a toggle. */
  pressed?: boolean | "mixed";
  /** Shows the triangle of a button that opens a menu. */
  caret?: boolean;
  /** Text next to the icon. */
  text?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

/** Tool button. It does not take the focus from the document when it is clicked. */
export function IconButton({ label, icon, shortcut, pressed, caret, text, className = "", children, onMouseDown, ...rest }: IconButtonProps) {
  return (
    <button
      type="button" className={`ui-tool ${className}`} aria-label={label} aria-pressed={pressed} data-tip={label} data-key={shortcut}
      onMouseDown={(event) => {
        event.preventDefault();
        onMouseDown?.(event);
      }}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      {children}
      {text != null && <span className="ui-tool-text">{text}</span>}
      {caret && <Caret />}
    </button>
  );
}
