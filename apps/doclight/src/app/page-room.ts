/** Room for the notes: 230 of text, its line and the gaps. The review margin asks for the same. */
const NOTES = 268;
const GAP = 16;

/**
 * Keeps the page still. The room for comments and changes is there from the start whenever the
 * window has it, so the first one that appears, or the last one that goes, does not move the text
 * under the hands of who is writing. Without that room, the page is in the middle.
 */
export function keepPagePlace(scroller: HTMLElement, stage: HTMLElement): () => void {
  const place = () => {
    const free = scroller.clientWidth - stage.offsetWidth;
    const right = free < NOTES + GAP ? "auto" : `${Math.max(NOTES, Math.floor(free / 2))}px`;
    // Above the class the review margin puts on the stage, which would only move it aside then.
    if (stage.style.getPropertyValue("margin-right") !== right) {
      stage.style.setProperty("margin-left", "auto", "important");
      stage.style.setProperty("margin-right", right, "important");
    }
  };
  const observer = new ResizeObserver(place);
  observer.observe(scroller);
  observer.observe(stage);
  place();
  return () => observer.disconnect();
}
