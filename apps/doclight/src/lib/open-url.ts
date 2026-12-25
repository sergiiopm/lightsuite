import { isTauri } from "@/lib/is-tauri";

export function sanitizeHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\s<>]/.test(trimmed)) return null;
  if (/^(javascript|vbscript|data|file):/i.test(trimmed)) return null;
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("#") && !trimmed.includes(":")) return trimmed;
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`;
  return null;
}

/** Relative path to another local file, e.g. `../src/page.ts` or `notas.md#seccion`. */
export function isRelativeHref(href: string): boolean {
  return !href.startsWith("#") && !href.startsWith("/") && !/^[a-z][a-z0-9+.-]*:/i.test(href);
}

/** Like `sanitizeHref`, but also keeps relative links found in documents. */
export function sanitizeDocumentHref(href: string | null | undefined): string | null {
  const safe = sanitizeHref(href);
  if (safe) return safe;
  const trimmed = href?.trim() ?? "";
  if (!trimmed || trimmed.length > 2048 || /[\s<>]/.test(trimmed)) return null;
  return isRelativeHref(trimmed) ? trimmed : null;
}

export async function openExternalUrl(url: string) {
  const safe = sanitizeHref(url);
  if (!safe || safe.startsWith("#")) return;

  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(safe);
    return;
  }

  window.open(safe, "_blank", "noopener,noreferrer");
}
