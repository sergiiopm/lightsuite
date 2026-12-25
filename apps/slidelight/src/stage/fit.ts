/**
 * Shrinks a text to its box as PowerPoint does. It works on the drawing of the engine, where
 * `--k` is the scale of the letters, `--r` what each line loses and `--q` the rounding of sizes
 * (see crates/pptx/assets/slide.css). The steps are the ones PowerPoint writes in its files.
 */
export interface Fit {
  /** Scale of the letters, 1 to 0.25. */
  scale: number;
  /** Taken from the spacing of the lines, 0 to 0.2. */
  less: number;
}

export const STEPS: readonly Fit[] = [
  [1, 0], [1, 0.1], [0.925, 0.1], [0.925, 0.2], [0.85, 0.2], [0.775, 0.2], [0.7, 0.2], [0.625, 0.2], [0.55, 0.2], [0.475, 0.2], [0.4, 0.2], [0.325, 0.2], [0.25, 0.2],
].map(([scale, less]) => ({ scale, less }));

export function applyFit(box: HTMLElement, { scale, less }: Fit): void {
  box.style.setProperty("--k", String(scale));
  box.style.setProperty("--r", String(less));
  box.style.setProperty("--q", scale < 1 ? "1" : ".01");
}

/** Pixels of the slide in a pixel of the window: the page shows it smaller or larger. */
function zoomOf(box: HTMLElement): number {
  const section = box.closest("section")!;
  return section.getBoundingClientRect().width / section.offsetWidth || 1;
}

/** Height of the text, without the margins of the box. */
export function textHeight(box: HTMLElement): number {
  const first = box.firstElementChild as HTMLElement | null;
  const last = box.lastElementChild as HTMLElement | null;
  if (!first || !last) return 0;
  const turned = box.closest<HTMLElement>(".s")?.style.transform || box.style.transform;
  // Whole pixels are enough for a turned box, whose rectangle says nothing.
  const inside = turned
    ? last.offsetTop + last.offsetHeight - first.offsetTop
    : (last.getBoundingClientRect().bottom - first.getBoundingClientRect().top) / zoomOf(box);
  const { marginTop } = getComputedStyle(first);
  const { marginBottom } = getComputedStyle(last);
  return inside + parseFloat(marginTop) + parseFloat(marginBottom);
}

const roomIn = (box: HTMLElement): number => {
  const { paddingTop, paddingBottom } = getComputedStyle(box);
  return parseFloat(box.style.height) - parseFloat(paddingTop) - parseFloat(paddingBottom);
};

/** Pixels that a box as tall as its text has to get taller, or shorter when negative. */
export const growth = (box: HTMLElement): number => (box.dataset.fit === "shape" ? textHeight(box) - roomIn(box) : 0);

/**
 * PowerPoint asks for a little air: in 90 boxes compared it never took a text filling more than 99.3 %.
 * A text a step too small is still inside its box; a step too large would spill in PowerPoint.
 */
const AIR = 0.994;

/** The first step in which the text fits, applied. `fits` is false when not even the last one is enough. */
export function fitBox(box: HTMLElement): Fit & { fits: boolean } {
  const room = roomIn(box) * AIR;
  for (const step of STEPS) {
    applyFit(box, step);
    if (textHeight(box) <= room) return { ...step, fits: true };
  }
  return { ...STEPS.at(-1)!, fits: false };
}

/** Shrinks the letters of a table until its rows are in the room of its place. PowerPoint does not do it by itself. */
export function fitTable(table: HTMLElement): number {
  const room = Number(table.dataset.room) + 1;
  for (const { scale } of STEPS) {
    applyFit(table, { scale, less: 0 });
    if (table.offsetHeight <= room) return scale;
  }
  return STEPS.at(-1)!.scale;
}
