/** Collects the styles, lists and media that converted content needs. */
import type { DocumentParts, MediaInfo, NodeJson, NumberingLevel } from "@/model/document";
import { nextId, setAt, type PartPath } from "../parts";
import { BUILT_IN_STYLES, createListLevels, type ListKind } from "../styles/defaults";

/** Media ids for images that are only known by address, such as those in Markdown files. */
export const SOURCE_MEDIA = "src:";

export interface Converted {
  content: NodeJson[];
  parts: DocumentParts;
  /** Changes made to the parts it started from. */
  patches: { path: PartPath; value: unknown }[];
}

export class PartsBuilder {
  readonly patches: Converted["patches"] = [];

  constructor(public parts: DocumentParts) {}

  set(path: PartPath, value: unknown) {
    this.parts = setAt(this.parts, path, value);
    this.patches.push({ path, value });
  }

  style(id: string): string {
    const { styles } = this.parts.styles;
    if (styles[id]) return id;
    const builtIn = BUILT_IN_STYLES[id];
    if (!builtIn) return id;
    const name = builtIn.name.toLowerCase();
    const existing = Object.values(styles).find((style) => style.type === builtIn.type && style.name.toLowerCase() === name);
    if (existing) return existing.id;
    const { defaultParagraphStyle } = this.parts.styles;
    const local = (other: string | undefined) => (other === "Normal" ? defaultParagraphStyle : other && this.style(other));
    this.set(["styles", "styles", id], { ...builtIn, basedOn: local(builtIn.basedOn), next: local(builtIn.next), dirty: true });
    return id;
  }

  list(kind: ListKind | NumberingLevel[], start = 1): string {
    const { lists } = this.parts.numbering;
    const numId = nextId(Object.keys(lists));
    const levels = typeof kind === "string" ? createListLevels(kind) : kind;
    if (start !== 1) levels[0] = { ...levels[0], start };
    this.set(["numbering", "lists", numId], {
      abstractId: nextId(Object.values(lists).map((list) => list.abstractId), 0), levels, dirty: true,
    });
    return numId;
  }

  media(url: string): MediaInfo {
    const id = SOURCE_MEDIA + url;
    const extension = /\.(\w+)(?:[?#]|$)/.exec(url)?.[1]?.toLowerCase() ?? "png";
    const info: MediaInfo = {
      id, mime: /^data:([\w/+.-]+)/.exec(url)?.[1] ?? `image/${extension === "jpg" ? "jpeg" : extension === "svg" ? "svg+xml" : extension}`,
    };
    if (!this.parts.media[id]) this.set(["media", id], info);
    return info;
  }

  done(content: NodeJson[]): Converted {
    return { content: content.length ? content : [{ type: "paragraph" }], parts: this.parts, patches: this.patches };
  }
}
