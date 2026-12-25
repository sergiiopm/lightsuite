/** Every primitive on one page, for screenshots and interaction tests. */
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@/ui/tokens.css";
import "@/ui/ui.css";
import {
  Button, Checkbox, Dialog, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, NumberField, Popover, Select, SidePanel, TextField,
} from "@/ui";
import { installTooltips } from "@/ui/tooltip";

installTooltips();
document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light";

function Demo() {
  const [dialog, setDialog] = useState(false);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [number, setNumber] = useState<number | null>(2.5);
  const [kind, setKind] = useState<"a" | "b" | "c" | null>("b");
  const [check, setCheck] = useState<boolean | "mixed">("mixed");
  const [text, setText] = useState("Informe");
  const [found, setFound] = useState("");
  const [picked, setPicked] = useState("Calibri");
  const area = useRef<HTMLDivElement>(null);
  const fields = (
    <>
      <TextField label="Nombre" value={text} onChange={setText} hint="Aparece en la portada" />
      <TextField label="Dirección" value="" onChange={() => undefined} placeholder="https://" error="Falta la dirección" />
      <NumberField label="Margen" value={number} onChange={setNumber} min={0} max={10} step={0.5} unit="cm" />
      <Select label="Estilo" value={kind} onChange={setKind} options={[{ value: "a", label: "Cuerpo" }, { value: "b", label: "Título 1" }, { value: "c", label: "Cita" }]} />
      <NumberField inline label="Sangría" value={null} onChange={setNumber} unit="cm" />
      <Checkbox checked={check} onChange={setCheck}>Repetir la fila de encabezado</Checkbox>
      <Checkbox checked onChange={() => undefined}>Activada</Checkbox>
      <Checkbox checked={false} disabled onChange={() => undefined}>No disponible</Checkbox>
    </>
  );
  return (
    <div style={{ display: "flex", height: "100vh", background: "var(--chrome)", color: "var(--ink)", font: "500 13px/1.4 var(--ui)" }}>
      <div ref={area} style={{ flex: 1, padding: 20, display: "flex", flexDirection: "column", gap: 16 }} onContextMenu={(event) => { event.preventDefault(); setPoint({ x: event.clientX, y: event.clientY }); }}>
        <div id="doc" contentEditable suppressContentEditableWarning style={{ padding: 8, background: "var(--paper)" }}>Texto del documento</div>
        <div style={{ display: "flex", gap: 2 }}>
          <IconButton icon="undo" label="Deshacer" shortcut="Ctrl Z" />
          <IconButton icon="redo" label="Rehacer" shortcut="Ctrl Y" disabled />
          <IconButton icon="bullets" label="Viñetas" pressed />
          <IconButton icon="numbers" label="Numeración" pressed="mixed" />
          <IconButton icon="spacing" label="Espaciado" pressed={false} caret />
          <Menu label="Fuente" trigger={(props) => <IconButton {...props} icon="plus" label="Abrir menú" text={picked} caret />}>
            <MenuLabel>Fuentes</MenuLabel>
            {["Calibri", "Cambria", "Georgia"].map((name) => (
              <MenuItem key={name} checked={name === picked} shortcut={name === "Cambria" ? "Ctrl Mayús C" : undefined} onSelect={() => setPicked(name)}>{name}</MenuItem>
            ))}
            <MenuSeparator />
            <MenuItem icon="image" onSelect={() => setDialog(true)}>Imagen…</MenuItem>
            <MenuItem icon="table" disabled onSelect={() => undefined}>Tabla</MenuItem>
          </Menu>
          <Menu label="Buscador" role="listbox" autoFocus trigger={(props) => <button {...props} type="button" className="ui-tool" data-tip="Buscador" aria-label="Abrir buscador">{found || "…"}</button>}>
            {(close) => (
              <>
                <input id="search" data-autofocus className="ui-input" onKeyDown={(event) => { if (event.key === "Enter") { setFound(event.currentTarget.value); close(); } }} />
                <MenuItem checked onSelect={() => undefined}>Elegida</MenuItem>
              </>
            )}
          </Menu>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Button onClick={() => setDialog(true)}>Abrir diálogo</Button><Button variant="primary">Guardar</Button>
          <Button variant="danger">No guardar</Button><Button disabled>Desactivado</Button>
        </div>
        <Popover open={point !== null} onClose={() => setPoint(null)} anchor={point ?? { x: 0, y: 0 }} role="menu">
          <MenuItem onSelect={() => undefined}>Cortar</MenuItem><MenuItem onSelect={() => undefined}>Copiar</MenuItem>
        </Popover>
      </div>
      <SidePanel title="Formato" onClose={() => undefined} footer={<Button>Restablecer</Button>}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>{fields}</div>
      </SidePanel>
      {dialog && (
        <Dialog
          title="Configurar página" onClose={() => setDialog(false)} onSubmit={() => setDialog(false)}
          footer={<><Button onClick={() => setDialog(false)}>Cancelar</Button><Button variant="primary" type="submit">Aplicar</Button></>}
        >{fields}</Dialog>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Demo />);
