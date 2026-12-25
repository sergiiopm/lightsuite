import { closePanel, openPanels } from "@/app/panel-state";
import { getPanel, type Panel } from "@/app/panels";
import { contentRevision, documents, useActive } from "@/app/session";
import { useStore } from "@/app/store";

const ids = new WeakMap<object, number>();
let nextId = 1;
const editorId = (editor: object) => ids.get(editor) ?? (ids.set(editor, nextId), nextId++);

/** The open panel of one kind, over the text where the cursor is. */
export function PanelOf({ kind }: { kind: Panel["kind"] }) {
  const open = useStore(openPanels, (value) => value[kind]);
  const key = useStore(documents, ({ active }) => active);
  // At once and not after painting: a header that closes takes its editor away.
  const editor = useActive((document, active) => (open?.whole ? document.editor : active), null, Object.is, contentRevision);
  const found = open && getPanel(open.name);
  if (!found || !editor) return null;
  const { component: Component } = found;
  return <Component key={`${open.name}-${key}-${editorId(editor)}`} editor={editor as never} props={open.props as never} close={() => closePanel(kind)} />;
}
