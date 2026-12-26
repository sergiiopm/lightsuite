/** The boxes of a form, to write in them where they are. The picture under them has the values that came with the file. */
import type { FieldBox, Sheet } from "~/app/model";
import type { Paper } from "~/app/paper";
import { addLayer, place, type Leaf } from "~/read/reader";

const OFF = "Off";
type Input = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
interface Made { field: FieldBox; element: HTMLElement }
const made = new WeakMap<HTMLElement, { key: string; list: Made[] }>();

/** What is written in the form of a page. Its copies have their own. */
type Form = Pick<Sheet, "source" | "copy">;
const valueOf = (paper: Paper, { source, copy }: Form, field: FieldBox): string | undefined => paper.doc.values.find((value) => value.source === source && value.copy === copy && value.name === field.name)?.value;
/** One step to undo for each time that one is in a box, and not for each letter. */
let writing: { paper: Paper; copy: number; name: string } | null = null;
const fill = (paper: Paper, { source, copy }: Form, field: FieldBox, value: string): void => {
  const same = writing?.paper === paper && writing.copy === copy && writing.name === field.name;
  writing = { paper, copy, name: field.name };
  void paper.edit({ do: "fill", source, copy, name: field.name, value }, same);
};

function make(paper: Paper, leaf: Leaf, field: FieldBox): HTMLElement {
  const { source, copy } = leaf.sheet;
  const form = { source, copy };
  const { kind, name } = field;
  let element: HTMLElement;
  if (kind === "check" || kind === "radio") {
    element = document.createElement("button");
    Object.assign(element, { type: "button" });
    element.setAttribute("role", kind === "check" ? "checkbox" : "radio");
    element.addEventListener("click", () => {
      const on = element.ariaChecked === "true";
      // A round one is only taken off by another one.
      if (on && kind === "radio") return;
      writing = null;
      fill(paper, form, field, on ? OFF : field.on);
    });
  } else if (kind === "text" || (kind === "combo" && field.free)) {
    const input = document.createElement(field.multiline ? "textarea" : "input");
    if (field.limit) input.maxLength = field.limit;
    if (field.password) (input as HTMLInputElement).type = "password";
    if (kind === "combo") {
      const list = document.createElement("datalist");
      list.id = `field-${leaf.sheet.id}-${name}`;
      list.append(...field.options.map((option) => new Option(option)));
      input.setAttribute("list", list.id);
      leaf.over("fields").append(list);
    }
    input.spellcheck = false;
    input.autocomplete = "off";
    input.addEventListener("input", () => fill(paper, form, field, input.value));
    element = input;
  } else {
    const select = document.createElement("select");
    if (kind === "list") {
      select.size = Math.max(2, field.options.length);
      select.multiple = field.many;
    } else if (!field.options.includes("")) select.append(new Option("", ""));
    select.append(...field.options.map((option) => new Option(option)));
    select.addEventListener("change", () => fill(paper, form, field, [...select.selectedOptions].map(({ value }) => value).join("\n")));
    element = select;
  }
  element.className = `field ${kind}`;
  element.setAttribute("aria-label", field.hint || name);
  // Without a drawing for when it is marked, there is nothing to save.
  if ((kind === "check" || kind === "radio") && !field.on) (element as HTMLButtonElement).disabled = true;
  if (field.hint) element.dataset.tip = field.hint;
  if (field.required) element.setAttribute("aria-required", "true");
  element.addEventListener("focus", () => {
    writing = null;
    if (paper.chosen.length || paper.range || paper.held !== null) {
      Object.assign(paper, { chosen: [], range: null, held: null });
      paper.pulse();
    }
  });
  element.addEventListener("keydown", (event) => {
    if (event.key === "Escape" || (event.key === "Enter" && element instanceof HTMLInputElement)) {
      event.preventDefault();
      event.stopPropagation();
      paper.focus();
    }
  });
  return element;
}
function show(element: HTMLElement, field: FieldBox, value: string | undefined): void {
  if (field.kind === "check" || field.kind === "radio") {
    const checked = String(value === undefined ? field.checked : value === field.on);
    if (element.ariaChecked !== checked) element.ariaChecked = checked;
    return;
  }
  const now = value ?? field.value;
  const input = element as Input;
  if (input instanceof HTMLSelectElement) {
    if (input.multiple) {
      const chosen = new Set(now.split("\n"));
      for (const option of input.options) option.selected = chosen.has(option.value);
      return;
    }
    // The file may keep a code that is not in the list of texts.
    if (now && ![...input.options].some((option) => option.value === now)) input.append(new Option(now));
  }
  // What is being typed comes first.
  if (input.value !== now && !(document.activeElement === input && writing)) input.value = now;
}
addLayer((leaf, paper, reader) => {
  const { facts } = leaf;
  if (!facts) return;
  const fields = facts.fields.filter(({ readOnly }) => !readOnly);
  if (!fields.length) return;
  const layer = leaf.over("fields");
  const can = paper.may.fill && paper.mode === "read";
  layer.toggleAttribute("inert", !can);
  layer.hidden = !paper.may.fill;
  let now = made.get(layer);
  const key = `${leaf.sheet.source}/${leaf.sheet.page}/${leaf.sheet.copy}`;
  if (now?.key !== key) {
    layer.replaceChildren();
    now = { key, list: fields.map((field) => ({ field, element: make(paper, leaf, field) })) };
    made.set(layer, now);
    layer.append(...now.list.map(({ element }) => element));
  }
  for (const { field, element } of now.list) {
    const box = reader.box(leaf, field.rect);
    place(element, box, leaf.scale);
    const lines = field.kind === "list" ? field.options.length : 1;
    const size = field.font || (field.multiline ? 11 : Math.min(12, Math.max(5, (box.h / lines) * 0.72)));
    element.style.fontSize = `${size * leaf.scale}px`;
    if (field.comb && field.limit) element.style.setProperty("--cell", `${(box.w / field.limit) * leaf.scale}px`);
    element.toggleAttribute("data-comb", field.comb);
    show(element, field, valueOf(paper, leaf.sheet, field));
  }
});
