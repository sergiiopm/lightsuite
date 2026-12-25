import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { columnWidths } from "../commands/tables";
import { tableDomAttrs } from "../schema/nodes";
import { twipsCss } from "../units";

/** Adds the column group, which prosemirror-tables also drives while a column is dragged. */
export class TableNodeView implements NodeView {
  readonly dom: HTMLTableElement;
  readonly contentDOM: HTMLElement;
  private readonly columns: HTMLElement;
  private widths = "";

  constructor(private node: PmNode, view: EditorView) {
    const { ownerDocument: page } = view.dom;
    this.dom = page.createElement("table");
    this.columns = this.dom.appendChild(page.createElement("colgroup"));
    this.contentDOM = this.dom.appendChild(page.createElement("tbody"));
    this.render();
  }

  private render() {
    const { class: className = "", style = "" } = tableDomAttrs(this.node);
    this.dom.className = className;
    this.dom.style.cssText = style;
    const widths = columnWidths(this.node);
    const key = widths.join();
    if (key === this.widths && this.columns.childElementCount === widths.length) return;
    this.widths = key;
    this.columns.replaceChildren(...widths.map((width) => {
      const column = this.dom.ownerDocument.createElement("col");
      column.style.width = twipsCss(width);
      return column;
    }));
  }

  update(node: PmNode) {
    if (node.type !== this.node.type) return false;
    const previous = this.node;
    this.node = node;
    // Typing in a cell changes the table node but neither its attributes nor its columns.
    if (!node.sameMarkup(previous) || node.firstChild?.childCount !== previous.firstChild?.childCount) this.render();
    return true;
  }

  ignoreMutation(record: ViewMutationRecord) {
    return record.type === "attributes" && (record.target === this.dom || this.columns.contains(record.target));
  }
}
