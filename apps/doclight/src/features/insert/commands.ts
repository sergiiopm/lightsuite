import type { AppCommand, CommandContext } from "@/app/commands";
import { can, getContext, getOutline, insertNoBreakHyphen, insertSoftHyphen, removeLink, run } from "@/editor/core";
import { updateAllFields } from "./fields";
import { pickImage, replaceImage } from "./media";

const kind = ({ editor }: CommandContext) => getContext(editor.state).object?.node.type.name;
const isImage = (context: CommandContext) => kind(context) === "image";
const isObject = (context: CommandContext) => isImage(context) || kind(context) === "shape";
const inText = ({ editor }: CommandContext) => editor.state.selection.$from.parent.isTextblock;

export const insertCommands: AppCommand[] = [
  { id: "insert.link", label: "features.insert.link", icon: "link", shortcut: "Mod+Shift+K", enabled: inText, run: ({ open }) => open("link") },
  { id: "insert.unlink", label: "features.insert.unlink", enabled: ({ editor }) => can(editor, removeLink), run: ({ editor }) => void run(editor, removeLink) },
  { id: "insert.toc", label: "features.insert.toc", icon: "toc", run: ({ open }) => open("toc"), enabled: ({ editor }) => editor.state.selection.$from.depth === 1 || getOutline(editor.state).length > 0 },
  { id: "insert.caption", label: "features.insert.caption", icon: "caption", run: ({ open }) => open("caption") },
  { id: "insert.bookmark", label: "features.insert.bookmark", run: ({ open }) => open("bookmark") },
  { id: "insert.crossReference", label: "features.insert.crossReference", enabled: inText, run: ({ open }) => open("reference") },
  { id: "insert.symbol", label: "features.insert.symbol", run: ({ open }) => open("symbol") },
  { id: "insert.date", label: "features.insert.date", enabled: inText, run: ({ open }) => open("date") },
  { id: "insert.nonBreakingHyphen", label: "features.insert.nonBreakingHyphen", shortcut: "Mod+Shift+_", run: ({ editor }) => void run(editor, insertNoBreakHyphen) },
  { id: "insert.softHyphen", label: "features.insert.softHyphen", run: ({ editor }) => void run(editor, insertSoftHyphen) },
  { id: "fields.update", label: "features.fields.update", shortcut: "F9", run: ({ editor }) => void updateAllFields(editor) },
  { id: "image.crop", label: "features.image.crop", icon: "crop", enabled: isImage, run: ({ open }) => open("crop") },
  { id: "image.alt", label: "features.image.alt", icon: "alt", enabled: isImage, run: ({ open }) => open("object", { focus: "alt" }) },
  { id: "image.layout", label: "features.image.layout", icon: "wSquare", enabled: isObject, run: ({ open }) => open("object", { focus: "layout" }) },
  { id: "image.replace", label: "features.image.replace", icon: "image", enabled: isImage, run: ({ editor }) => void pickImage().then((file) => file && replaceImage(editor, file)) },
  { id: "shape.format", label: "features.shape.format", icon: "shape", enabled: (context) => kind(context) === "shape", run: ({ open }) => open("object", { focus: "look" }) },
  { id: "table.properties", label: "features.table.properties", icon: "table", enabled: ({ editor }) => Boolean(getContext(editor.state).table), run: ({ open }) => open("table") },
];
