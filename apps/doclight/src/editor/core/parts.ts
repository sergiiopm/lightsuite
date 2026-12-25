/**
 * Everything around the body (styles, lists, comments, notes…) lives in a plugin and
 * changes through a step, so each command is one undo entry whether it touches the
 * text, the parts or both.
 */
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Step, StepMap, StepResult } from "@tiptap/pm/transform";
import type { DocumentParts } from "@/model/document";

export type PartPath = readonly string[];

type Tree = Record<string, unknown>;

export function getAt(root: unknown, path: PartPath): unknown {
  return path.reduce<unknown>((value, key) => (value as Tree | undefined)?.[key], root);
}

/** Copy on write along `path`; `undefined` removes the key. */
export function setAt<T>(root: T, path: PartPath, value: unknown): T {
  if (path.length === 0) return value as T;
  const [key, ...rest] = path;
  const copy: Tree = { ...((root ?? {}) as Tree) };
  const next = rest.length ? setAt(copy[key], rest, value) : value;
  if (next === undefined) delete copy[key];
  else copy[key] = next;
  return copy as T;
}

export class PartStep extends Step {
  constructor(
    readonly path: PartPath,
    readonly value: unknown,
    readonly previous: unknown,
  ) {
    super();
  }
  apply(doc: PmNode) {
    return StepResult.ok(doc);
  }
  override getMap() {
    return StepMap.empty;
  }
  invert() {
    return new PartStep(this.path, this.previous, this.value);
  }
  map() {
    return this;
  }
  toJSON() {
    return { stepType: "doclightPart", path: this.path, value: this.value, previous: this.previous };
  }
  static override fromJSON(_schema: unknown, json: { path: string[]; value: unknown; previous: unknown }) {
    return new PartStep(json.path, json.value, json.previous);
  }
}
Step.jsonID("doclightPart", PartStep as unknown as Parameters<typeof Step.jsonID>[1]);

export const partsKey = new PluginKey<DocumentParts>("doclight-parts");

function applySteps(parts: DocumentParts, tr: Transaction): DocumentParts {
  let next = tr.getMeta(partsKey) as DocumentParts | undefined ?? parts;
  for (const step of tr.steps) if (step instanceof PartStep) next = setAt(next, step.path, step.value);
  return next;
}

export function partsPlugin(initial: DocumentParts): Plugin<DocumentParts> {
  return new Plugin<DocumentParts>({
    key: partsKey,
    state: { init: () => initial, apply: (tr, parts) => applySteps(parts, tr) },
  });
}

export function getParts(state: EditorState): DocumentParts {
  const parts = partsKey.getState(state);
  if (!parts) throw new Error("The Doclight parts plugin is missing");
  return parts;
}

/** Parts as they are after the steps already in `tr`. */
export const partsAfter = (state: EditorState, tr: Transaction): DocumentParts => applySteps(getParts(state), tr);

export function setPart(state: EditorState, tr: Transaction, path: PartPath, value: unknown): Transaction {
  return tr.step(new PartStep(path, value, getAt(partsAfter(state, tr), path)));
}

/** Replaces the parts without an undo entry, for example after the engine renumbers something on save. */
export const replaceParts = (tr: Transaction, parts: DocumentParts): Transaction =>
  tr.setMeta(partsKey, parts).setMeta("addToHistory", false);

const NUMBER = /^\d+$/;
/** Next free numeric id, the kind Word uses for lists, comments and notes. */
export function nextId(existing: Iterable<string>, first = 1): string {
  let highest = first - 1;
  for (const id of existing) if (NUMBER.test(id)) highest = Math.max(highest, Number(id));
  return String(highest + 1);
}
