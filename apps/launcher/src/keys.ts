/** The arrows go through the apps and the documents, as one list. Sideways, through the buttons of an app. */
export function installKeys(): void {
  // For the ring of the focus. Before anybody, because the same key opens the menus and the questions.
  window.addEventListener("pointerdown", () => { document.documentElement.dataset.pointer = ""; }, true);
  window.addEventListener("keydown", () => { delete document.documentElement.dataset.pointer; }, true);
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    const active = document.activeElement;
    if (active?.closest("dialog, [popover]")) return;
    const line = active?.closest("[data-line]");
    if (line && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const buttons = [...line.querySelectorAll<HTMLElement>("button")];
      buttons[buttons.indexOf(active as HTMLElement) + (event.key === "ArrowRight" ? 1 : -1)]?.focus();
      return;
    }
    const lines = [...document.querySelectorAll<HTMLElement>("[data-line]")];
    const at = line ? lines.indexOf(line as HTMLElement) : -1;
    const next = { ArrowDown: at + 1, ArrowUp: at < 0 ? 0 : at - 1, Home: 0, End: lines.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const to = lines[Math.max(0, Math.min(next, lines.length - 1))];
    const button = to?.matches("[data-main]") ? to : to?.querySelector<HTMLElement>("[data-main]");
    button?.focus();
    button?.scrollIntoView({ block: "nearest" });
  });
}
