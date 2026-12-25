/** Word's files, converted with docx2json, and what Word made of them. Needs the CLI built by tools/word-qa or cargo. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DocumentParts, NodeJson } from "@/model/document";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const corpus = path.join(root, "tests/docx-corpus");
const exe = process.platform === "win32" ? "docx2json.exe" : "docx2json";
export const cli = [
  process.env.DOCX_CLI_DIR, path.join(root, "tools/word-qa/.work/cargo/release"), path.join(root, "target/release"),
  path.join(root, "crates/docx/target/release"), path.join(root, "crates/docx/target/debug"),
].filter((folder): folder is string => Boolean(folder)).map((folder) => path.join(folder, exe)).find(existsSync);

export interface Reference {
  file: string;
  sha256: string;
  pages: number;
  breaks: { page: number; paragraph: number; offset: number }[];
  paragraphs: { i: number; page: number; y?: number; lines?: number[]; text: string }[];
}
export interface CorpusFile { name: string; sha256: string; reference: Reference; read(): { body: NodeJson; parts: DocumentParts } }

/** A file as the app reads it. */
export function readDocx(source: string): { body: NodeJson; parts: DocumentParts } {
  const folder = mkdtempSync(path.join(tmpdir(), "dl-corpus-"));
  try {
    const target = path.join(folder, "model.json");
    execFileSync(cli!, [source, target], { stdio: "ignore" });
    return JSON.parse(readFileSync(target, "utf8"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function corpusFiles(prefixes: string[] = []): CorpusFile[] {
  return readdirSync(path.join(corpus, "files")).filter((file) => file.endsWith(".docx"))
    .map((file) => ({ file, name: file.slice(0, -5) }))
    .filter(({ name }) => existsSync(path.join(corpus, "reference", `${name}.json`)) && (!prefixes.length || prefixes.some((prefix) => name.startsWith(prefix))))
    .map(({ file, name }) => {
      const source = path.join(corpus, "files", file);
      return {
        name, sha256: createHash("sha256").update(readFileSync(source)).digest("hex"),
        reference: JSON.parse(readFileSync(path.join(corpus, "reference", `${name}.json`), "utf8")) as Reference,
        read: () => readDocx(source),
      };
    });
}
