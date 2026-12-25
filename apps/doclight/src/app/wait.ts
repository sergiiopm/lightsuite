/** Nothing that somebody waits for may take for ever. Rejects with `TooLong` when `work` has not ended in `ms`. */
export class TooLong extends Error {}

export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new TooLong()), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
