import { BLOCK_COLS, BLOCK_ROWS, type BlockKey, type CellStyle, type WorkbookEngine } from "@/engine/contract";
import type { CellRange, DocumentId, SheetId, StyleId } from "@/engine/types";
import { toGridBlock, type GridBlock } from "@/grid/data/GridBlock";

const AT_ONCE = 64;
/** Blocks kept. Many more than a page needs. */
const KEPT = 2048;

/** The cells of a sheet for its print. What is asked for is there, or it is empty. */
export class PrintCells {
  private readonly blocks = new Map<string, GridBlock | null>();
  private readonly styles = new Map<StyleId, CellStyle>();

  constructor(private readonly engine: WorkbookEngine, private readonly doc: DocumentId, private readonly sheet: SheetId) {}

  get(br: number, bc: number): GridBlock | undefined { return this.blocks.get(`${br} ${bc}`) ?? undefined; }
  isKnownEmpty(br: number, bc: number): boolean { return this.blocks.get(`${br} ${bc}`) === null; }
  style = (id: StyleId): CellStyle => this.styles.get(id) ?? {};

  async load(range: CellRange): Promise<void> {
    const missing: BlockKey[] = [];
    for (let br = Math.floor(range.r0 / BLOCK_ROWS); br <= Math.floor(range.r1 / BLOCK_ROWS); br++) {
      for (let bc = Math.floor(range.c0 / BLOCK_COLS); bc <= Math.floor(range.c1 / BLOCK_COLS); bc++) if (!this.blocks.has(`${br} ${bc}`)) missing.push({ br, bc });
    }
    if (this.blocks.size + missing.length > KEPT) {
      const [r0, r1] = [Math.floor(range.r0 / BLOCK_ROWS), Math.floor(range.r1 / BLOCK_ROWS)];
      for (const key of this.blocks.keys()) if (Number(key.split(" ")[0]) < r0 || Number(key.split(" ")[0]) > r1) this.blocks.delete(key);
    }
    for (let i = 0; i < missing.length; i += AT_ONCE) {
      const keys = missing.slice(i, i + AT_ONCE);
      const come = (await this.engine.fetchBlocks(this.doc, { sheet: this.sheet, keys, priority: 0 })).filter((block) => block.sheet === this.sheet);
      const unknown = new Set<StyleId>();
      for (const block of come) for (const id of block.styleIds) if (id !== 0 && !this.styles.has(id)) unknown.add(id);
      if (unknown.size > 0) for (const [id, style] of await this.engine.getStyles(this.doc, [...unknown])) this.styles.set(id, style);
      for (const { br, bc } of keys) this.blocks.set(`${br} ${bc}`, null);
      for (const block of come) this.blocks.set(`${block.br} ${block.bc}`, toGridBlock(block));
    }
  }
}
