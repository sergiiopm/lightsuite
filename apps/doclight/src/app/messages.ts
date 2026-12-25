/** Questions that need an answer, and notices that do not. The shell draws both. */
import { createStore } from "@/app/store";

export interface Choice<T extends string = string> {
  value: T;
  label: string;
  variant?: "plain" | "primary" | "danger";
  /** Off while no option is marked. */
  needsOptions?: boolean;
}
export interface Option {
  key: string;
  label: string;
  detail?: string;
}
export interface Question {
  id: number;
  title: string;
  text?: string;
  items?: string[];
  /** With a box each to choose which ones the answer is about. All start marked. */
  options?: Option[];
  choices: Choice[];
  /** Answer of Escape. */
  cancel: string;
  answer(value: string, chosen: string[]): void;
}
export const question = createStore<Question | null>(null);

let last: Promise<unknown> = Promise.resolve();
let asked = 0;
type Asking<T extends string> = Omit<Question, "id" | "answer" | "choices" | "cancel"> & { choices: Choice<T>[]; cancel: NoInfer<T> };
/** Modal question. Two at the same time wait for each other. */
export const ask = <T extends string>(options: Asking<T>): Promise<T> => askAbout(options).then(({ answer }) => answer);
/** The same about some of the `options`. */
export function askAbout<T extends string>(options: Asking<T>): Promise<{ answer: T; chosen: string[] }> {
  const next = last.then(() => new Promise<{ answer: T; chosen: string[] }>((resolve) => {
    question.set({
      ...options, id: (asked += 1),
      answer(value, chosen) {
        question.set(null);
        resolve({ answer: value as T, chosen });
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
/** Those of one document, or of all of them. */
export function dismissTag(tag: string, document?: string): void {
  const goes = (item: Notice) => item.tag === tag && (!document || item.document === document);
  notices.set((list) => (list.some(goes) ? list.filter((item) => !goes(item)) : list));
}
