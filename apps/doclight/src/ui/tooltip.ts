/**
 * One tooltip for the whole window. Any element with `data-tip` gets it, and
 * `data-key` adds the shortcut. The first waits; moving to a neighbour is instant.
 */
let tip: HTMLElement | null = null;
let owner: Element | null = null;
let timer = 0;
let hiddenAt = 0;
let resting = false;

function hide() {
  clearTimeout(timer);
  owner = null;
  if (tip?.matches(":popover-open")) {
    hiddenAt = performance.now();
    tip.hidePopover();
  }
}

function show(target: HTMLElement) {
  if (!target.isConnected || target.getAttribute("aria-expanded") === "true") return;
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "ui-tip";
    tip.popover = "manual";
    tip.setAttribute("aria-hidden", "true");
    document.body.append(tip);
  }
  const { tip: text, key } = target.dataset;
  tip.replaceChildren(text ?? "");
  if (key) {
    const kbd = document.createElement("kbd");
    kbd.textContent = key;
    tip.append(kbd);
  }
  // Inside a modal dialog everything outside it is inert, but still painted above.
  if (!tip.matches(":popover-open")) tip.showPopover();
  const from = target.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = tip;
  const below = from.bottom + 6;
  tip.style.left = `${Math.max(6, Math.min(innerWidth - width - 6, from.left + from.width / 2 - width / 2))}px`;
  tip.style.top = `${below + height > innerHeight - 6 ? from.top - height - 6 : below}px`;
}

/** None until the pointer moves in the page. For a window that comes under it, as the one that it is carrying. */
export function restTooltips(): void {
  hide();
  resting = true;
  let place = "";
  const move = ({ clientX, clientY }: PointerEvent) => {
    const now = `${clientX} ${clientY}`;
    place ||= now;
    if (now === place) return;
    resting = false;
    document.removeEventListener("pointermove", move);
  };
  document.addEventListener("pointermove", move);
}

export function installTooltips(): () => void {
  const over = (event: PointerEvent) => {
    const target = (event.target as Element | null)?.closest?.<HTMLElement>("[data-tip]") ?? null;
    if (target === owner) return;
    hide();
    if (!target || resting || event.pointerType === "touch") return;
    owner = target;
    timer = window.setTimeout(() => show(target), performance.now() - hiddenAt < 250 ? 0 : 500);
  };
  const focus = (event: FocusEvent) => {
    const target = event.target as HTMLElement;
    if (!target.dataset?.tip || !target.matches(":focus-visible")) return;
    hide();
    owner = target;
    // Not at once: a popover that closes gives the focus back, and until it ends nothing else can be shown.
    timer = window.setTimeout(() => show(target));
  };
  document.addEventListener("pointerover", over);
  document.addEventListener("focusin", focus);
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("blur", hide);
  return () => {
    hide();
    document.removeEventListener("pointerover", over);
    document.removeEventListener("focusin", focus);
    document.removeEventListener("focusout", hide);
    document.removeEventListener("pointerdown", hide, true);
    document.removeEventListener("keydown", hide, true);
    window.removeEventListener("blur", hide);
  };
}
