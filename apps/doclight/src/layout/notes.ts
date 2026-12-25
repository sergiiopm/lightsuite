/** Room taken at the bottom of a page by footnotes. */

export interface NoteInfo {
  /** Bottom of every line, from the top of the note. */
  lines: number[];
}

/** Lines `from` up to `to` of a note, on one page. */
export interface NoteSlice {
  id: string;
  from: number;
  to: number;
  height: number;
}

export type NoteLookup = (id: string) => NoteInfo | null;

const heightOf = (info: NoteInfo, from: number, to: number) =>
  (info.lines[to - 1] ?? 0) - (from > 0 ? info.lines[from - 1] : 0);

/** How many of the lines left go on this page; a single line is not left alone on either side. */
export function linesThatFit(lines: readonly number[], from: number, room: number): number {
  const base = from > 0 ? lines[from - 1] : 0;
  let to = from;
  while (to < lines.length && lines[to] - base <= room + 0.1) to += 1;
  if (to === lines.length || to === from) return to;
  if (lines.length - to === 1) to -= 1;
  if (from === 0 && to === 1) to = 0;
  return Math.max(to, from);
}

export interface RoomSnapshot {
  count: number;
  carry: NoteSlice[];
}

/**
 * Notes only ever get added while lines are placed from top to bottom, and a line is
 * placed only together with (the start of) its notes. The body can then never take
 * back room that a note already has, which is what makes other schemes oscillate.
 */
export class NoteRoom {
  readonly slices: NoteSlice[] = [];
  /** Rest of a note that did not fit; goes on in the next page. */
  carry: NoteSlice[] = [];

  constructor(
    private readonly lookup: NoteLookup,
    private readonly separator: number,
  ) {}

  get height(): number {
    if (this.slices.length === 0) return 0;
    return this.separator + this.slices.reduce((sum, slice) => sum + slice.height, 0);
  }
  get closed(): boolean {
    return this.carry.length > 0;
  }

  /** Continues the notes left by the previous page, keeping `reserve` for the text. */
  resume(carry: readonly NoteSlice[], limit: number, reserve: number): void {
    let room = limit - reserve - this.separator;
    for (let index = 0; index < carry.length; index += 1) {
      const slice = this.take(carry[index].id, carry[index].from, room, index === 0);
      if (!slice) {
        this.carry = [...carry.slice(index)];
        return;
      }
      this.slices.push(slice);
      room -= slice.height;
      const info = this.lookup(slice.id);
      if (info && slice.to < info.lines.length) {
        this.carry = [{ id: slice.id, from: slice.to, to: info.lines.length, height: 0 }, ...carry.slice(index + 1)];
        return;
      }
    }
  }

  private take(id: string, from: number, room: number, force: boolean): NoteSlice | null {
    const info = this.lookup(id);
    if (!info || info.lines.length === 0) return { id, from: 0, to: 0, height: 0 };
    let to = linesThatFit(info.lines, from, room);
    if (to === from) {
      if (!force) return null;
      to = from + 1;
    }
    return { id, from, to, height: heightOf(info, from, to) };
  }

  /** Reserves the notes of a line that ends at `bottom`. Returns false, unchanged, when they do not fit. */
  add(bottom: number, limit: number, ids: readonly string[], force = false): boolean {
    if (ids.length === 0) return force || bottom + this.height <= limit + 0.1;
    if (this.closed && !force) return false;
    const before = this.save();
    let room = limit - bottom - (this.slices.length ? this.height : this.separator);
    for (let index = 0; index < ids.length; index += 1) {
      if (this.closed) {
        this.carry.push({ id: ids[index], from: 0, to: 0, height: 0 });
        continue;
      }
      const slice = this.take(ids[index], 0, room, force);
      if (!slice) {
        this.restore(before);
        return false;
      }
      this.slices.push(slice);
      room -= slice.height;
      const total = this.lookup(ids[index])?.lines.length ?? 0;
      if (slice.to < total) {
        // Only the last note of a line may be cut.
        if (index < ids.length - 1 && !force) {
          this.restore(before);
          return false;
        }
        this.carry = [{ id: slice.id, from: slice.to, to: total, height: 0 }];
      }
    }
    return true;
  }

  save(): RoomSnapshot {
    return { count: this.slices.length, carry: [...this.carry] };
  }
  restore(snapshot: RoomSnapshot): void {
    this.slices.length = snapshot.count;
    this.carry = [...snapshot.carry];
  }
}
