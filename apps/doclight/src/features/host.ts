/**
 * What the features need from the application: images, new documents and files. The shell
 * implements it over the native side; the default keeps everything in memory, for tests.
 */
import type { Editor } from "@tiptap/core";
import type { DocumentParts, MediaInfo, NodeJson } from "@/model/document";

export interface FeatureDocument {
  /** Title of the tab, or file name without extension. */
  title: string;
  body: NodeJson;
  parts: DocumentParts;
}

export interface SaveProgress { done: number; total: number }

export interface FeatureHost {
  /** Country chosen in Windows, such as "ES". Empty when it is not known. */
  country(): string;
  /** Stores an image in the package of the document and returns its id and size. */
  addMedia(editor: Editor, file: Blob, name: string): Promise<MediaInfo>;
  /** The same as `resolveMedia` of the editor. */
  mediaUrl(editor: Editor, mediaId: string): string | null | Promise<string | null>;
  /** Before writing page numbers. False if a font is missing and the person prefers not to go on. */
  confirmPages(editor: Editor): Promise<boolean>;
  /**
   * Opens an unsaved document in a new tab. With `source`, the document uses images and
   * preserved parts of that one, so start from a copy of its package.
   */
  openDocument(document: FeatureDocument, source?: Editor): Promise<void>;
  /**
   * Asks for a folder and writes one .docx for each name, which is a valid file name without extension
   * and different from the others. Asks before replacing files. `make` is called one at a time, so a
   * thousand letters are never in memory together. Resolves to null when the user cancels, and `failed`
   * says why it stopped before the end.
   */
  saveDocuments(
    names: readonly string[], make: (index: number) => Omit<FeatureDocument, "title">, source: Editor,
    options: { onProgress(progress: SaveProgress): void; signal: AbortSignal },
  ): Promise<{ saved: number; folder: string; failed?: string } | null>;
}

async function imageSize(file: Blob): Promise<{ width: number; height: number } | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { width: image.naturalWidth, height: image.naturalHeight };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface MemoryHost extends FeatureHost {
  urls: Map<string, string>;
  opened: FeatureDocument[];
  saved: FeatureDocument[];
}

export function createMemoryHost(): MemoryHost {
  const host: MemoryHost = {
    urls: new Map(), opened: [], saved: [],
    country: () => "",
    async addMedia(_editor, file) {
      const id = `memory-${host.urls.size + 1}`;
      host.urls.set(id, URL.createObjectURL(file));
      return { id, mime: file.type, ...(await imageSize(file)) };
    },
    mediaUrl: (_editor, id) => host.urls.get(id) ?? null,
    confirmPages: async () => true,
    async openDocument(document) { host.opened.push(document); },
    async saveDocuments(names, make, _source, { onProgress, signal }) {
      const total = names.length;
      let done = 0;
      for (; done < total && !signal.aborted; done += 1) {
        host.saved.push({ title: names[done], ...make(done) });
        onProgress({ done: done + 1, total });
      }
      return { saved: done, folder: "" };
    },
  };
  return host;
}

let current: FeatureHost | null = null;
export const setFeatureHost = (host: FeatureHost): void => void (current = host);
export const getFeatureHost = (): FeatureHost => (current ??= createMemoryHost());
