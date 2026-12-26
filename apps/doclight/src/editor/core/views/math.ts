import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorView, NodeView, ViewMutationRecord } from "@tiptap/pm/view";
import { ommlToMathml } from "./omml";

const rendered = new Map<string, string>();

export class MathView implements NodeView {
  readonly dom: HTMLElement;

  constructor(private node: PmNode, view: EditorView) {
    this.dom = view.dom.ownerDocument.createElement("span");
    this.dom.className = "dl-math";
    this.dom.contentEditable = "false";
    this.render();
  }

  private render() {
    const { omml, display } = this.node.attrs as { omml: string; display: boolean };
    this.dom.toggleAttribute("data-display", display);
    const key = `${display}${omml}`;
    let mathml = rendered.get(key);
    if (mathml === undefined) rendered.set(key, (mathml = ommlToMathml(omml, display)));
    // The converter escapes all text it takes from the document.
    this.dom.innerHTML = mathml;
    if (!mathml) this.dom.textContent = "[?]";
  }

  update(node: PmNode) {
    if (node.type !== this.node.type) return false;
    if (!node.sameMarkup(this.node)) {
      this.node = node;
      this.render();
    }
    return true;
  }
  /** A click can leave the caret of the browser in here, and the document has to know. */
  ignoreMutation({ type }: ViewMutationRecord) {
    return type !== "selection";
  }
}
