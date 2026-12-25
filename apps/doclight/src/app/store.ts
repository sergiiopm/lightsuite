/** Smallest possible observable value, readable outside React. */
import { useRef, useSyncExternalStore } from "react";

export interface Store<T> {
  get(): T;
  set(next: T | ((value: T) => T)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const result = typeof next === "function" ? (next as (value: T) => T)(value) : next;
      if (Object.is(result, value)) return;
      value = result;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const sameShape = (a: unknown, b: unknown): boolean => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

/** Part of a store. The component renders again only when that part changes. */
export function useStore<T, R = T>(store: Store<T>, select: (value: T) => R = (value) => value as unknown as R, equal: (a: R, b: R) => boolean = Object.is): R {
  const last = useRef<{ source: T; value: R } | null>(null);
  return useSyncExternalStore(store.subscribe, () => {
    const source = store.get();
    if (last.current && Object.is(last.current.source, source)) {
      const again = select(source);
      if (equal(last.current.value, again)) return last.current.value;
      last.current = { source, value: again };
      return again;
    }
    const value = select(source);
    last.current = { source, value: last.current && equal(last.current.value, value) ? last.current.value : value };
    return last.current.value;
  });
}
