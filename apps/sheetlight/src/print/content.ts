import { BLOCK_COLS, BLOCK_ROWS, CellKind } from "@/engine/contract";
import type { CellRange } from "@/engine/types";
import { measureFont, PX, scaled } from "./paper";
import { SvgFonts } from "./svg-context";
import type { SheetToPrint } from "./job";

/** Sheets with more rows are taken as the engine says that they are. */
const LOOKED_AT = 200_000;
/** Excel shows no more of a text that goes out of its cell. */
const DRAWN = 1024;

/** From the first cell of the sheet to the last one that is seen: with a text, a fill, a border, a chart or a picture. */
export async function contentOf(sheet: SheetToPrint): Promise<CellRange | null> {
  const { info, cells, geometry, charts, pictures, font } = sheet;
  const used = info.usedRange;
  let last = -1;
  let right = -1;
  const reach = (row: number, col: number) => {
    if (row > last) last = row;
    if (col > right) right = col;
  };
  if (used && used.r1 > LOOKED_AT) reach(used.r1, used.c1);
  else if (used) {
    const fonts = new SvgFonts();
    const px = (points: number) => (points * 4) / 3;
    // Columns are wider in the paper than on the screen, and texts are not.
    const wider = scaled(font, measureFont(font[0]), 100).col(1000) / (1000 * PX);
    for (let r0 = Math.floor(used.r0 / BLOCK_ROWS) * BLOCK_ROWS; r0 <= used.r1; r0 += BLOCK_ROWS * 16) {
      const r1 = Math.min(used.r1, r0 + BLOCK_ROWS * 16 - 1);
      await cells.load({ r0, r1, c0: used.c0, c1: used.c1 });
      for (let row = Math.max(r0, used.r0); row <= r1; row++) {
        for (let col = used.c1, isLast = true; col >= used.c0; col--) {
          const block = cells.get(Math.floor(row / BLOCK_ROWS), Math.floor(col / BLOCK_COLS));
          if (!block) {
            // On to the block at the left.
            col -= col % BLOCK_COLS;
            continue;
          }
          const i = (row % BLOCK_ROWS) * BLOCK_COLS + (col % BLOCK_COLS);
          const text = block.texts[i];
          if (text === null && !block.styleIds[i] && !block.marks?.has(i)) continue;
          const style = cells.style(block.styleIds[i]);
          if (text === null && !block.marks?.has(i) && !style.fill && !style.borderTop && !style.borderBottom && !style.borderLeft && !style.borderRight) continue;
          reach(row, col);
          if (text !== null && isLast) {
            isLast = false;
            // The text that goes out of its cell is printed too.
            const goes = block.kinds[i] === CellKind.Text && !style.wrap && !style.rotation && !style.shrinkToFit && ["general", "left", "center"].includes(style.hAlign ?? "general");
            if (!goes || geometry.merges.size > 0 && geometry.merges.query({ r0: row, r1: row, c0: col, c1: col }).length > 0) continue;
            const width = fonts.text(`${style.bold ? "bold " : ""}${px(style.fontSize ?? font[1])}px "${style.fontFamily ?? font[0]}", Calibri, Carlito, sans-serif`, text.slice(0, DRAWN)).width;
            // One in the middle goes out as much at each side.
            const end = style.hAlign === "center"
              ? (geometry.cols.offsetOf(col) + geometry.cols.endOf(col) + width / wider) / 2
              : geometry.cols.offsetOf(col) + 3 + width / wider;
            if (end > geometry.cols.endOf(col)) reach(row, geometry.cols.indexAt(end - 1));
          }
        }
      }
    }
  }
  for (const merge of info.merges) if (merge.r0 <= last && merge.c0 <= right) reach(merge.r1, merge.c1);
  for (const { anchor } of [...charts, ...pictures.filter((picture) => !picture.size)]) {
    reach(Math.max(0, anchor.to.row - (anchor.to.dy > 0 ? 0 : 1)), Math.max(0, anchor.to.col - (anchor.to.dx > 0 ? 0 : 1)));
  }
  for (const { anchor: { from }, size } of pictures) {
    if (size) reach(geometry.rows.indexAt(geometry.rows.offsetOf(from.row) + from.dy + size[1] - 1), geometry.cols.indexAt(geometry.cols.offsetOf(from.col) + from.dx + size[0] - 1));
  }
  return last < 0 ? null : { r0: 0, c0: 0, r1: last, c1: right };
}
