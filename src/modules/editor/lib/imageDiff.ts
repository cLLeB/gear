// Comparing two versions of a picture.

import type { GitBlob } from "@/modules/ai/lib/native";

// Only formats the WebView2 (Chromium) engine can decode, so a broken picture
// is never shown. TIFF and HEIC are left out for that reason.
const MIME: Record<string, string> = {
  png: "image/png",
  apng: "image/apng",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  pjpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  bmp: "image/bmp",
  avif: "image/avif",
};

const ext = (path: string) => /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";

export const isImagePath = (path: string): boolean => Object.keys(MIME).includes(ext(path));

export type Side = { kind: "none" } | { kind: "note"; text: string } | { kind: "image"; url: string; bytes: number };

/** What to show for one version of a picture. */
export function sideOf(blob: GitBlob, path: string): Side {
  if (blob.kind === "missing") return { kind: "none" };
  if (blob.kind === "large") return { kind: "note", text: "Too large to show (over 20 MB)" };
  // "version https://git-lfs…": git holds a note saying where the picture is, not the picture.
  if (blob.base64.startsWith("dmVyc2lvbiBodHRwczovL2dpdC1sZnMu")) return { kind: "note", text: "Kept in Git LFS, so this version isn't stored here" };
  return { kind: "image", url: `data:${MIME[ext(path)] ?? "image/png"};base64,${blob.base64}`, bytes: blob.size };
}

export interface Size {
  w: number;
  h: number;
}

/** How much to scale both pictures so the larger one fits; small icons are enlarged by whole steps. */
export function fitScale(sizes: readonly Size[], room: Size): number {
  const w = Math.max(1, ...sizes.map((s) => s.w));
  const h = Math.max(1, ...sizes.map((s) => s.h));
  const fit = Math.min(room.w / w, room.h / h);
  if (fit < 1) return Math.max(fit, 0.01);
  return Math.max(w, h) <= 128 ? Math.min(8, Math.max(1, Math.floor(fit))) : 1;
}

/** "−12%", "+3.4%" or "same size" between two byte counts. */
export function sizeChange(before: number, after: number): string {
  if (before === after) return "same size";
  if (!before) return "";
  const p = ((after - before) / before) * 100;
  const n = Math.abs(p) >= 10 ? Math.abs(p).toFixed(0) : Math.abs(p).toFixed(1);
  return `${p < 0 ? "−" : "+"}${n}%`;
}
