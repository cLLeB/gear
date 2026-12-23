// A long paste becomes an attachment, so the message being written stays readable.

const MIN_CHARS = 2_500;
const MIN_LINES = 30;

export function isLongPaste(text: string): boolean {
  return text.length >= MIN_CHARS || text.split("\n", MIN_LINES + 1).length > MIN_LINES;
}

/** A name that says what was pasted, unlike the ones already attached. */
export function pasteName(text: string, taken: readonly string[]): string {
  const lines = text.trim().split("\n");
  const first = lines[0].trim().replace(/[<>"]/g, "").replace(/\s+/g, " ").slice(0, 28);
  const base = `pasted ${lines.length} line${lines.length === 1 ? "" : "s"}${first ? `: ${first}` : ""}`;
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} (${n})`;
  return name;
}
