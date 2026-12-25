/**
 * Tops of the notes: each beside its text, never on top of another. The active one stays at its
 * place, the ones above give way upwards and the ones below downwards.
 */
export function placeNotes(anchors: readonly number[], heights: readonly number[], active: number, gap: number): number[] {
  const tops = [...anchors];
  if (active >= 0) {
    for (let index = active - 1; index >= 0; index -= 1) {
      tops[index] = Math.min(tops[index], tops[index + 1] - gap - heights[index]);
      if (tops[index] === anchors[index]) break;
    }
  }
  let floor = 0;
  for (let index = 0; index < tops.length; index += 1) {
    tops[index] = Math.max(tops[index], floor);
    floor = tops[index] + heights[index] + gap;
  }
  return tops;
}
