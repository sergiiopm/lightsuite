import {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject,
} from "react";
import { Icon } from "@/ui/Icon";
import type { IconName } from "@/ui/icons";
import { giveFocus } from "@/ui/focus";
import { fromKeyboard } from "@/ui/input-mode";

export type PopoverAnchor = RefObject<Element | null> | { x: number; y: number };

const ITEMS = '[role^="menuitem"]:not(:disabled),[role="option"]:not(:disabled)';
const FOCUSABLE = `${ITEMS},input:not(:disabled),select:not(:disabled),button:not(:disabled)`;
const CloseContext = createContext<() => void>(() => undefined);
/** Closes the popover a component is in. */
export const useClosePopover = () => useContext(CloseContext);

function place(element: HTMLElement, anchor: PopoverAnchor, align: "start" | "end") {
  const box = "current" in anchor ? anchor.current?.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  if (!box) return;
  const gap = "current" in anchor ? 5 : 0;
  const { offsetWidth: width } = element;
  element.style.maxHeight = "";
  const below = innerHeight - box.bottom - gap - 8;
  const above = box.top - gap - 8;
  const natural = element.offsetHeight;
  const up = natural > below && above > below;
  element.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
  const height = Math.min(natural, Math.max(120, up ? above : below));
  const left = align === "end" ? box.right - width : box.left;
  element.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, left))}px`;
  element.style.top = `${Math.max(8, up ? box.top - gap - height : box.bottom + gap)}px`;
}

export interface PopoverProps {
  open: boolean;
  onClose(): void;
  /** Element it hangs from, or a point of the window. */
  anchor: PopoverAnchor;
  align?: "start" | "end";
  /** `menu` moves with the arrows; `dialog` is for free content. */
  role?: "menu" | "listbox" | "dialog";
  label?: string;
  /** Moves the focus inside even when it was opened with the pointer. It goes to `data-autofocus`, or to what is chosen, or to the first control. */
  autoFocus?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * Floating surface over the native popover: always on top, closes with Escape or a click
 * outside. Render it next to its button. Opened with the pointer, the document keeps the focus.
 */
export function Popover({ open, onClose, anchor, align = "start", role = "dialog", label, autoFocus, className = "", style, children }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  const close = useRef(onClose);
  close.current = onClose;
  if (open && !mounted) setMounted(true);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const instant = fromKeyboard();
    element.toggleAttribute("data-instant", instant);
    if (!open) {
      if (element.matches(":popover-open")) element.hidePopover();
      return;
    }
    const before = document.activeElement as HTMLElement | null;
    element.showPopover();
    place(element, anchor, align);
    if (instant || autoFocus) {
      const start = element.querySelector<HTMLElement>("[data-autofocus]")
        ?? element.querySelector<HTMLElement>('[aria-checked="true"],[aria-selected="true"]')
        ?? element.querySelector<HTMLElement>(FOCUSABLE);
      start?.focus();
      start?.scrollIntoView({ block: "nearest" });
    }
    const resized = () => place(element, anchor, align);
    window.addEventListener("resize", resized);
    return () => {
      window.removeEventListener("resize", resized);
      if (before?.isConnected && (element.contains(document.activeElement) || document.activeElement === document.body)) {
        giveFocus(before);
      }
    };
    // The anchor is read when it opens.
  }, [open, mounted]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    // The browser closes it with Escape or a click outside.
    const before = (event: Event) => {
      if ((event as ToggleEvent).newState === "closed") element.toggleAttribute("data-instant", fromKeyboard());
    };
    const after = (event: Event) => {
      if ((event as ToggleEvent).newState !== "closed") return;
      close.current();
      // Keeps the content while it fades out.
      window.setTimeout(() => { if (!element.matches(":popover-open")) setMounted(false); }, 120);
    };
    element.addEventListener("beforetoggle", before);
    element.addEventListener("toggle", after);
    return () => {
      element.removeEventListener("beforetoggle", before);
      element.removeEventListener("toggle", after);
    };
  }, [mounted]);

  const onKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    // If this closes it, the button that gets the focus back would hear the same key and open it again.
    if (event.key === "Enter" && event.target instanceof HTMLInputElement && !event.target.form) event.preventDefault();
    if (event.key === "Tab" && role !== "dialog") {
      event.preventDefault();
      close.current();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1, Home: "first", End: "last" }[event.key];
    const typing = event.target instanceof HTMLInputElement;
    if (step === undefined || role === "dialog" || (typing && typeof step === "string")) {
      if (!typing && role !== "dialog" && event.key.length === 1 && !event.ctrlKey && !event.altKey) {
        const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
        const at = items.indexOf(document.activeElement as HTMLElement);
        const letter = event.key.toLocaleLowerCase();
        [...items.slice(at + 1), ...items.slice(0, at + 1)].find((item) => item.textContent?.trim().toLocaleLowerCase().startsWith(letter))?.focus();
      }
      return;
    }
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = step === "first" ? 0 : step === "last" ? items.length - 1
      : at < 0 ? (step === 1 ? 0 : items.length - 1) : (at + (step as number) + items.length) % items.length;
    items[next].focus();
  }, [role]);

  if (!mounted) return null;
  return (
    <CloseContext value={() => close.current()}>
      <div
        ref={ref} popover="auto" className={`ui-pop ${className}`} role={role} aria-label={label} style={style} onKeyDown={onKeyDown}
        onMouseDown={(event) => { if (!(event.target as Element).closest("input,select,textarea")) event.preventDefault(); }}
      >
        {children}
      </div>
    </CloseContext>
  );
}

export interface MenuProps {
  /** Receives what the button needs. Spread it on a `Button` or `IconButton`. */
  trigger(props: MenuTriggerProps): ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  role?: PopoverProps["role"];
  align?: "start" | "end";
  autoFocus?: boolean;
  label?: string;
  className?: string;
  onOpen?(): void;
}
export interface MenuTriggerProps {
  ref: RefObject<HTMLButtonElement | null>;
  "aria-haspopup": "menu" | "listbox" | "dialog";
  "aria-expanded": boolean;
  "aria-controls": string;
  onPointerDown(): void;
  onClick(): void;
}

/** The contents are only worked out while the menu is open. */
const MenuBody = ({ render, close }: { render(close: () => void): ReactNode; close(): void }) => render(close);

/** A button and the popover it opens. */
export function Menu({ trigger, children, role = "menu", onOpen, ...rest }: MenuProps) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      {trigger({
        ref: anchor, "aria-haspopup": role, "aria-expanded": open, "aria-controls": id,
        // The click outside closes it before the button hears it: without this it would open again.
        onPointerDown: () => { wasOpen.current = open; },
        onClick: () => {
          if (wasOpen.current && !fromKeyboard()) {
            wasOpen.current = false;
            return setOpen(false);
          }
          onOpen?.();
          setOpen(!open);
        },
      })}
      <Popover open={open} onClose={close} anchor={anchor} role={role} {...rest}>
        {typeof children === "function" ? <MenuBody render={children} close={close} /> : children}
      </Popover>
    </>
  );
}

export interface MenuItemProps {
  icon?: IconName;
  shortcut?: string;
  /** Defined when the item is a choice. */
  checked?: boolean;
  disabled?: boolean;
  onSelect(): void;
  /** Stays open after choosing. */
  keepOpen?: boolean;
  style?: CSSProperties;
  title?: string;
  className?: string;
  children: ReactNode;
}
export function MenuItem({ icon, shortcut, checked, disabled, onSelect, keepOpen, className = "", children, ...rest }: MenuItemProps) {
  const close = useClosePopover();
  return (
    <button
      type="button" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} tabIndex={-1} disabled={disabled}
      className={`ui-item ${className}`}
      onClick={() => {
        if (!keepOpen) close();
        onSelect();
      }}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      <span className="ui-item-text">{children}</span>
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  );
}
export const MenuSeparator = () => <hr className="ui-separator" role="separator" />;
export const MenuLabel = ({ children }: { children: ReactNode }) => <div className="ui-menu-label">{children}</div>;
