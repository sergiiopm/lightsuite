// @vitest-environment happy-dom
import { readFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { backend, BackendError, describeError } from "@/app/backend";
import { setLanguage } from "@/app/i18n";

const controls = window.doclight!;

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string) => {
    const bytes = await readFile(`${process.cwd()}${decodeURIComponent(url)}`).catch(() => null);
    return new Response(bytes ? new Uint8Array(bytes) : null, { status: bytes ? 200 : 404 });
  });
});

describe("browser backend", () => {
  it("opens, saves and reopens a document", async () => {
    const file = await backend.open("51-proposal-en.docx");
    if (file.format !== "docx") throw new Error("wrong format");
    expect(file.body.type).toBe("doc");
    const image = Object.keys(file.parts.media)[0];
    expect(backend.mediaUrl(file.id, image)).toBe("/src-tauri/fixtures/media/51-proposal-en/image1.png");
    await expect(backend.open("51-proposal-en.docx")).rejects.toMatchObject({ code: "alreadyOpen", documentId: file.id });
    file.body.content = [];
    expect(await backend.saveDocx(file.id, "copy.docx", file)).toEqual({ path: "copy.docx", name: "copy.docx" });
    await backend.close(file.id);
    expect(await backend.open("copy.docx")).toMatchObject({ format: "docx", body: { content: [] } });
    expect((await backend.recentFiles())[0].path).toBe("copy.docx");
  });

  it("reads text and offers recovery only for closed sessions", async () => {
    const file = await backend.open("02-titulos.md");
    expect(file).toMatchObject({ format: "md", name: "02-titulos.md" });
    await backend.saveSnapshot(file.id, "Notas", { text: "x", encoding: "utf-8", eol: "lf" });
    expect(await backend.recoveries()).toEqual([]);
  });

  it("fails on demand with a text for the user", async () => {
    controls.failNext("newDocx", "diskFull");
    const error = await backend.newDocx().catch((e) => e);
    expect(error).toBeInstanceOf(BackendError);
    setLanguage("en");
    expect(describeError(error)).toContain("disk is full");
    expect((await backend.newDocx()).path).toBeNull();
    await expect(backend.open("missing.docx")).rejects.toMatchObject({ code: "notFound" });
  });
});
