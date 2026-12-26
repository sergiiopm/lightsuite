import type { CellAddress, CellRange, DocumentId, SheetId } from "@/engine/types";

/** "Insert chart" request sent from a command to the `ChartLayer` of a document. */
export interface ChartInsertRequest {
  readonly doc: DocumentId;
  readonly sheet: SheetId;
  readonly ranges: ReadonlyArray<CellRange>;
  readonly active: CellAddress;
}

type InsertListener = (request: ChartInsertRequest) => void;
const insertListeners = new Map<DocumentId, Set<InsertListener>>();

/** Used by `ChartLayer`: receives insert requests for its document. */
export function onChartInsertRequest(doc: DocumentId, listener: InsertListener): () => void {
  let set = insertListeners.get(doc);
  if (!set) {
    set = new Set();
    insertListeners.set(doc, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) insertListeners.delete(doc);
  };
}

/** Asks the chart layer of `request.doc` to open the insert dialog. False if none is mounted. */
export function requestChartInsert(request: ChartInsertRequest): boolean {
  const set = insertListeners.get(request.doc);
  if (!set || set.size === 0) return false;
  for (const listener of set) listener(request);
  return true;
}
