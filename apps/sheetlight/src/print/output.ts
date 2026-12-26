import { isTauri } from "@/lib/is-tauri";
import type { Layout, PrintJob } from "./job";
import { paperSize } from "./paper";

/** Pages drawn before the window breathes. */
const AT_ONCE = 6;

export interface OutputOptions {
  /** Where the PDF goes. Without it, the pages go to the print window of the system. */
  readonly pdf?: string;
  readonly signal: AbortSignal;
  onPage(done: number): void;
}

/** Puts the pages in the document, where only the paper sees them, and prints them. */
export async function output(job: PrintJob, layout: Layout, { pdf, signal, onPage }: OutputOptions): Promise<void> {
  const root = document.createElement("div");
  root.id = "sl-print";
  const papers = new Map<string, string>();
  try {
    for (const [i, page] of layout.pages.entries()) {
      const [width, height] = paperSize(page.setup);
      const size = `${width}mm ${height}mm`;
      let paper = papers.get(size);
      if (!paper) papers.set(size, (paper = `sl-paper${papers.size}`));
      const sheet = document.createElement("div");
      sheet.style.cssText = `page:${paper};width:${width}mm;height:${height}mm`;
      sheet.innerHTML = await job.draw(page, layout.count);
      root.append(sheet);
      if (i % AT_ONCE === AT_ONCE - 1) {
        onPage(i + 1);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (signal.aborted) return;
    }
    const style = document.createElement("style");
    style.textContent = [...papers].map(([size, name]) => `@page ${name}{size:${size};margin:0}`).join("") + job.fonts.css();
    root.prepend(style);
    document.body.append(root);
    await Promise.all([...root.querySelectorAll("image")].map((image) => ready(image.getAttribute("href")!)));
    await document.fonts.ready;
    if (signal.aborted) return;
    // It is the title of the PDF and the name that the system proposes.
    const title = document.title;
    document.title = job.file.replace(/\.[^.]+$/, "");
    try {
      if (pdf) await (await import("@tauri-apps/api/core")).invoke("export_pdf", { path: pdf });
      else window.print();
    } finally {
      document.title = title;
    }
  } finally {
    root.remove();
  }
}

/** Decoded, so that it is there when the page is printed. */
async function ready(address: string): Promise<void> {
  const image = new Image();
  image.src = address;
  await image.decode().catch(() => undefined);
}

export async function pickPdfPath(job: PrintJob): Promise<string | null> {
  if (!isTauri()) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ defaultPath: `${job.folder}${job.file.replace(/\.[^.]+$/, "")}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
}
