import { getSchema } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { markExtensions } from "./marks";
import { nodeExtensions } from "./nodes";

export * from "./shapes";
export { cellDomAttrs, paragraphDomAttrs, tableDomAttrs } from "./nodes";

/** Nodes and marks only. `createDoclightExtensions` adds the behavior. */
export const schemaExtensions = [...nodeExtensions, ...markExtensions];

let shared: Schema | undefined;
/** Schema for code that runs without an editor (conversion, tests, pagination fixtures). */
export function doclightSchema(): Schema {
  shared ??= getSchema(schemaExtensions);
  return shared;
}
