/** Class names for style ids, which may hold spaces or any letter. */
const cache = new Map<string, string>();

function encode(id: string): string {
  let encoded = cache.get(id);
  if (encoded === undefined) {
    encoded = id.replace(/[^A-Za-z0-9-]/gu, (char) => `_${char.codePointAt(0)!.toString(16)}`);
    cache.set(id, encoded);
  }
  return encoded;
}

export const DEFAULT_PARAGRAPH_CLASS = "s-default";
export const DEFAULT_TABLE_CLASS = "ts-default";
export const paragraphStyleClass = (id: string) => `s_${encode(id)}`;
export const charStyleClass = (id: string) => `cs_${encode(id)}`;
export const tableStyleClass = (id: string) => `ts_${encode(id)}`;
export const listClass = (numId: string, level: number) => `n_${encode(numId)}-${level}`;
export const listLabelClass = (numId: string, level: number) => `nl_${encode(numId)}-${level}`;
