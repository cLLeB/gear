export function pathToFileUri(path: string): string {
  let p = path.replace(/\\/g, "/");
  if (!p.startsWith("/")) p = `/${p}`;
  return `file://${p
    .split("/")
    .map((seg) =>
      encodeURIComponent(seg).replace(/%3A/g, ":").replace(/%2B/g, "+"),
    )
    .join("/")}`;
}

export function fileUriToPath(uri: string): string | null {
  if (!uri.startsWith("file://")) return null;
  let p = decodeURIComponent(uri.slice("file://".length));
  // Windows drive-letter URIs carry a leading slash: file:///C:/dir
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
  return p;
}

/** The same file whichever way a server spells its address (file:///c%3A/x, file:///C:/x). */
export function uriKey(uri: string): string {
  const path = fileUriToPath(uri);
  if (path === null) return uri;
  return /^[A-Za-z]:\//.test(path) ? path.toLowerCase() : path;
}
