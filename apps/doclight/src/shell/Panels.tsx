import { closePanel, openPanels } from "@/app/panel-state";
import { getPanel, type Panel } from "@/app/panels";
import { documents, getDocument } from "@/app/session";
import { useStore } from "@/app/store";

/** The open panel of one kind, over the active document. */
export function PanelOf({ kind }: { kind: Panel["kind"] }) {
  const open = useStore(openPanels, (value) => value[kind]);
  const key = useStore(documents, ({ active }) => active);
  const editor = getDocument(key)?.editor;
  const found = open && getPanel(open.name);
  if (!found || !editor) return null;
  const { component: Component } = found;
  return <Component key={`${open.name}-${key}`} editor={editor as never} props={open.props as never} close={() => closePanel(kind)} />;
}
