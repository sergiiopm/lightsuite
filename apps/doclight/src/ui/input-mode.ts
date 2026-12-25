/** Whether the last action came from the keyboard. Nothing it triggers is animated. */
let keyboard = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", () => { keyboard = true; }, true);
  window.addEventListener("pointerdown", () => { keyboard = false; }, true);
  window.addEventListener("pointermove", (event) => { if (event.buttons) keyboard = false; }, { capture: true, passive: true });
}
export const fromKeyboard = (): boolean => keyboard;
