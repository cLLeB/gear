/**
 * Whether two paths name the same file. Paths reach the tab list from many
 * places (the explorer, an agent's tool call, a traceback) with either slash,
 * and Windows drive paths are case-insensitive, so `C:\a\b.py` and `c:/a/b.py`
 * must open one tab, not two.
 */
export function samePath(a: string, b: string): boolean {
  if (a === b) return true;
  const na = a.replace(/\\/g, "/");
  const nb = b.replace(/\\/g, "/");
  if (na === nb) return true;
  const windows = /^[a-zA-Z]:\//.test(na) || /^\/\/[^/]/.test(na);
  return windows && na.toLowerCase() === nb.toLowerCase();
}
