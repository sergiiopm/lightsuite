/** Questions that need an answer, and notices that do not. The shell draws both. */
import { createStore } from "@/app/store";

export interface Choice<T extends string = string> {
  value: T;
  label: string;
  variant?: "plain" | "primary" | "danger";
}
export interface Question {
  title: string;
  text?: string;
  items?: string[];
  choices: Choice[];
  /** Answer of Escape. */
  cancel: string;
  answer(value: string): void;
}
export const question = createStore<Question | null>(null);

let last: Promise<unknown> = Promise.resolve();
/** Modal question. Two at the same time wait for each other. */
export function ask<T extends string>(options: Omit<Question, "answer" | "choices" | "cancel"> & { choices: Choice<T>[]; cancel: NoInfer<T> }): Promise<T> {
  const next = last.then(() => new Promise<T>((resolve) => {
    question.set({
      ...options,
      answer(value) {
        question.set(null);
        resolve(value as T);
      },
    });
  }));
  last = next;
  return next;
}

export interface Notice {
  id: number;
  tone: "info" | "error";
  text: string;
  /** Shown only with this document. */
  document?: string;
  /** Replaces the one with the same tag. */
  tag?: string;
  actions?: { label: string; run(): void }[];
}
export const notices = createStore<Notice[]>([]);
let nextId = 1;

/** Without `lasting`, information goes away on its own; errors always stay until they are closed. */
export function notify(notice: Omit<Notice, "id" | "tone"> & { tone?: Notice["tone"]; lasting?: boolean }): number {
  const { lasting, ...rest } = notice;
  const item: Notice = { tone: "info", ...rest, id: nextId++ };
  notices.set((list) => [...list.filter((other) => !item.tag || other.tag !== item.tag || other.document !== item.document), item]);
  if (item.tone === "info" && !lasting) setTimeout(() => dismiss(item.id), 5000 + item.text.length * 30);
  return item.id;
}
export const dismiss = (id: number): void => notices.set((list) => (list.some((item) => item.id === id) ? list.filter((item) => item.id !== id) : list));
export const dismissTag = (tag: string, document: string): void =>
  notices.set((list) => (list.some((item) => item.tag === tag && item.document === document) ? list.filter((item) => item.tag !== tag || item.document !== document) : list));
