/** Something taken to the edge of a slide seen big goes on, and the slide moves under it. */
const NEAR = 28;

export function atEdge(element: HTMLElement): { follow(event: PointerEvent, again: () => void): void; stop(): void } {
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  return {
    follow({ clientX, clientY }, again) {
      stop();
      const view = element.closest(".show-view");
      if (!view) return;
      const { left, top, right, bottom } = view.getBoundingClientRect();
      const past = (at: number, from: number, to: number) => Math.max(-NEAR, Math.min(NEAR, at < from + NEAR ? at - from - NEAR : at > to - NEAR ? at - to + NEAR : 0)) / 2;
      const [x, y] = [past(clientX, left, right), past(clientY, top, bottom)];
      if (!x && !y) return;
      frame = requestAnimationFrame(() => {
        const [wasX, wasY] = [view.scrollLeft, view.scrollTop];
        view.scrollBy({ left: x, top: y, behavior: "instant" });
        if (view.scrollLeft !== wasX || view.scrollTop !== wasY) again();
      });
    },
    stop,
  };
}
