import type { ParagraphChange } from "@/model/document";

/** When a paragraph is split, a pending change of format is of both halves and the rest, of the one with the old mark. */
export const formatOnly = (change: ParagraphChange | null): ParagraphChange | null => (change?.format ? { format: change.format } : null);
export function withoutFormat(change: ParagraphChange | null): ParagraphChange | null {
  const { format: _format, ...rest } = change ?? {};
  return Object.keys(rest).length ? rest : null;
}
