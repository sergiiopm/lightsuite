/** What can be drawn on a slide. Shapes have the name of their preset, as `GALLERY` of `crates/pptx/src/arrange.rs`. */
import type { MessageKey } from "@/app/i18n";
import type { Route } from "~/app/model";
import "./locales";

/** Lines, by their way and their arrows, at the start and at the end. */
export const LINES = {
  line: ["straight", false, false], arrow: ["straight", false, true], doubleArrow: ["straight", true, true],
  elbow: ["elbow", false, false], elbowArrow: ["elbow", false, true], curve: ["curve", false, false], curveArrow: ["curve", false, true],
} as const satisfies Record<string, readonly [Route, boolean, boolean]>;
export type Line = keyof typeof LINES;

/** Sizes, in pixels of the slide, of what is not drawn by dragging. */
const SHAPES = {
  rect: [200, 120], roundRect: [200, 120], snip1Rect: [200, 120], round2SameRect: [200, 120],
  ellipse: [160, 160], triangle: [160, 140], rtTriangle: [160, 140], parallelogram: [200, 120], trapezoid: [200, 120], diamond: [160, 160], pentagon: [160, 152], hexagon: [180, 156], octagon: [160, 160],
  plus: [160, 160], donut: [160, 160], can: [120, 160], cube: [160, 160], cloud: [200, 140], heart: [160, 150],
  rightArrow: [200, 110], leftArrow: [200, 110], upArrow: [110, 200], downArrow: [110, 200], leftRightArrow: [220, 110], upDownArrow: [110, 220], homePlate: [200, 100], chevron: [200, 110],
  flowChartProcess: [180, 110], flowChartDecision: [200, 130], flowChartTerminator: [180, 70], flowChartInputOutput: [180, 110], flowChartDocument: [180, 120], flowChartMagneticDisk: [140, 140],
  wedgeRectCallout: [200, 120], wedgeRoundRectCallout: [200, 120], wedgeEllipseCallout: [200, 130], cloudCallout: [200, 130],
  star4: [160, 160], star5: [160, 152], star8: [160, 160], irregularSeal1: [170, 160],
} as const satisfies Record<string, readonly [number, number]>;
type Shape = keyof typeof SHAPES;
/** What the next press on the slide draws. */
export type Drawing = "text" | Line | Shape;

export const isLine = (drawing: Drawing): drawing is Line => drawing in LINES;
export const sizeOf = (drawing: Drawing): readonly [number, number] => (drawing === "text" ? [360, 40] : isLine(drawing) ? [240, 0] : SHAPES[drawing]);

type Group = "lines" | "rectangles" | "basic" | "arrows" | "flow" | "callouts" | "stars";
const from = (first: Shape, last: Shape): Drawing[] => {
  const all = Object.keys(SHAPES) as Shape[];
  return all.slice(all.indexOf(first), all.indexOf(last) + 1);
};
export const GROUPS: readonly { name: Group; items: readonly Drawing[] }[] = [
  { name: "lines", items: Object.keys(LINES) as Line[] },
  { name: "rectangles", items: from("rect", "round2SameRect") },
  { name: "basic", items: from("ellipse", "heart") },
  { name: "arrows", items: from("rightArrow", "chevron") },
  { name: "flow", items: from("flowChartProcess", "flowChartMagneticDisk") },
  { name: "callouts", items: from("wedgeRectCallout", "cloudCallout") },
  { name: "stars", items: from("star4", "irregularSeal1") },
];
/** Each one with its name and other words to find it by. */
export const ALL: readonly { drawing: Drawing; label: MessageKey; words: MessageKey }[] = [
  { drawing: "text", label: "shapes.text", words: "shapes.wordsText" },
  ...GROUPS.flatMap(({ name, items }) => items.map((drawing) => ({ drawing, label: `shapes.${drawing}` as MessageKey, words: `shapes.words${name[0].toUpperCase()}${name.slice(1)}` as MessageKey }))),
];

/** The way of a line in the pixels of whoever draws it. */
export function wayOf(line: Line, [x1, y1]: readonly [number, number], [x2, y2]: readonly [number, number]): string {
  const middle = (x1 + x2) / 2;
  switch (LINES[line][0]) {
    case "straight": return `M${x1} ${y1}L${x2} ${y2}`;
    case "elbow": return `M${x1} ${y1}H${middle}V${y2}H${x2}`;
    case "curve": return `M${x1} ${y1}C${(x1 + middle) / 2} ${y1} ${middle} ${(3 * y1 + y2) / 4} ${middle} ${(y1 + y2) / 2}S${(middle + x2) / 2} ${y2} ${x2} ${y2}`;
  }
}
