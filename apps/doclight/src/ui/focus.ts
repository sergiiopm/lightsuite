/**
 * Gives the focus back. A text with an image or an equation selected writes its selection again,
 * because the browser alone would put the cursor at the start.
 */
export function giveFocus(element: HTMLElement | null): void {
  if (!element?.isConnected) return;
  const { editor } = element as { editor?: { isDestroyed: boolean; view: { dom: HTMLElement; focus(): void } } };
  if (editor && !editor.isDestroyed && editor.view.dom === element) editor.view.focus();
  else element.focus({ preventScroll: true });
}
