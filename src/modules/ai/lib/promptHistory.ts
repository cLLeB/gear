// Messages sent before, recalled with the up arrow as in a shell.

const KEY = "gear.ai.promptHistory";
const MAX = 200;
const MAX_LENGTH = 8_000;

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

let entries: string[] | null = null;
/** Position while browsing: entries.length is the text being written. */
let at = -1;
let draft = "";

const all = () => (entries ??= load());

export function rememberPrompt(text: string): void {
  const t = text.trim();
  at = -1;
  if (!t || t.length > MAX_LENGTH) return;
  entries = [...all().filter((e) => e !== t), t].slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* kept for this session */
  }
}

/** The previous (-1) or next (+1) message, or null when there is none that way. */
export function recallPrompt(step: -1 | 1, current: string): string | null {
  const list = all();
  // Edited after recalling: that text is the new draft.
  if (at >= 0 && at < list.length && current !== list[at]) at = -1;
  if (at < 0) {
    if (step > 0 || !list.length) return null;
    at = list.length;
    draft = current;
  }
  const next = at + step;
  if (next < 0 || next > list.length) return null;
  at = next;
  if (at === list.length) {
    at = -1;
    return draft;
  }
  return list[at];
}

export const isRecalling = () => at >= 0;

export function resetPromptHistoryForTests(list: string[] = []): void {
  entries = list;
  at = -1;
}
