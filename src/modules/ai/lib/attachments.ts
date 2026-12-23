// Reading files dropped, pasted or picked into the AI box.

import type { ProviderId } from "../config";

export type FileAttachment = {
  id: string;
  name: string;
  kind: "image" | "pdf" | "text" | "selection";
  mediaType: string;
  url?: string;
  text?: string;
  size: number;
  /** For kind === "selection": which surface it came from. */
  source?: "terminal" | "editor";
};

export const MAX_TEXT_INLINE = 200_000;
const MAX_BINARY = 20 * 1024 * 1024;

/** Providers whose API takes a PDF as it is, pages and figures included. */
const READS_PDF: ReadonlySet<ProviderId> = new Set(["anthropic", "openai", "google"]);
export const readsPdf = (p: ProviderId) => READS_PDF.has(p);

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;

/** A NUL byte early on means it isn't text, whatever its name says. */
export function looksBinary(bytes: Uint8Array): boolean {
  return bytes.subarray(0, 8_000).includes(0);
}

function toDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** The attachment, or why this file can't be one. */
export async function readAttachment(file: File, dataUrl = toDataUrl): Promise<FileAttachment | { problem: string }> {
  const base = { id: `${file.name}-${file.size}-${file.lastModified}`, name: file.name, size: file.size };
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (file.type.startsWith("image/") || isPdf) {
    if (file.size > MAX_BINARY) return { problem: `${file.name} is ${mb(file.size)}; the limit is ${mb(MAX_BINARY)}` };
    const url = await dataUrl(file);
    return isPdf ? { ...base, kind: "pdf", mediaType: "application/pdf", url: url.replace(/^data:[^;,]*/, "data:application/pdf") } : { ...base, kind: "image", mediaType: file.type, url };
  }
  if (looksBinary(new Uint8Array(await file.slice(0, 8_000).arrayBuffer()))) return { problem: `${file.name} isn't text, an image or a PDF` };
  if (file.size > MAX_TEXT_INLINE) return { problem: `${file.name} is too long to attach (${mb(file.size)}). Attach it with @ or name its path, and the AI reads the parts it needs` };
  return { ...base, kind: "text", mediaType: file.type || "text/plain", text: await file.text() };
}
