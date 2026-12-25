import type { Node as PmNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { DocumentParts, ParagraphProps } from "@/model/document";
import type { StoryKind, Variant } from "./geometry";
import type { StoryRenderer } from "./stories";

/** `web`: one continuous column without pages. */
export type ViewMode = "pages" | "web";

export interface LayoutInfo {
  mode: ViewMode;
  zoom: number;
  /** False while the end of a long document is still being laid out; `pageCount` grows meanwhile. */
  complete: boolean;
  pageCount: number;
  /** Page in the middle of the window, from 1. */
  currentPage: number;
  warnings: string[];
}

export interface PageInfo {
  page: number;
  /** As printed: number format and restarts applied. */
  label: string;
  sectionId: string;
  /** Added so that a section starts on an even or odd page. */
  blank: boolean;
  /** Unzoomed pixels from the top left of the stage. */
  top: number;
  left: number;
  width: number;
  height: number;
  bodyTop: number;
  bodyBottom: number;
  regions: number;
  notes: { id: string; from: number; to: number }[];
  endnotes: { id: string; from: number; to: number }[];
  /** Document positions where the page starts and where its last block ends. -1 without text. */
  from: number;
  to: number;
}

export interface StoryEditRequest {
  page: number;
  kind: StoryKind;
  variant: Variant;
  /** Null when no section has one yet. */
  storyId: string | null;
  sectionId: string;
  /** Comes from an earlier section; editing it changes both. */
  inherited: boolean;
  event: MouseEvent | null;
}

export type NoteKind = "footnote" | "endnote";

export interface NoteRequest {
  kind: NoteKind;
  id: string;
  page: number;
  event: MouseEvent;
}

export interface PaginationOptions {
  parts(state: EditorState): DocumentParts;
  /** Effective paragraph properties: styles, lists and direct formatting. */
  paragraphProps(node: PmNode, parts: DocumentParts): ParagraphProps;
  mode?: ViewMode;
  /** 1 is 100%. */
  zoom?: number;
  /** Space between pages, pixels. */
  pageGap?: number;
  /** Width of the text in the continuous view, pixels. */
  webWidth?: number;
  /** Element that scrolls. Found from the DOM by default. */
  scroller?(): HTMLElement | null;
  /** Called when any value changes, at most once per frame while scrolling. */
  onChange?(info: LayoutInfo): void;
  /** Double click on a header or footer. */
  onEditStory?(request: StoryEditRequest): void;
  /** Click on the text of a note at the bottom of a page or at the end. `beginNoteEdit` opens it. */
  onNoteClick?(request: NoteRequest): void;
  renderStory?: StoryRenderer;
}

export interface LayoutMeta { add: Decoration[]; remove: Decoration[] }
export interface LayoutPluginState { set: DecorationSet }
