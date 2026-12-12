/**
 * Program arguments remembered per file: set once ("Run with arguments…"),
 * used by every later run of that file until cleared. Kept in this browser's
 * storage — a per-user convenience, like a launch config nobody commits.
 */

const KEY = "gear.run.args";
const MAX_FILES = 200;

type Store = Record<string, { args: string; at: number }>;

const keyOf = (path: string) => path.replace(/\\/g, "/").toLowerCase();

function load(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function save(store: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // storage full or blocked: the arguments just aren't remembered
  }
}

export function getRunArgs(path: string): string {
  return load()[keyOf(path)]?.args ?? "";
}

export function setRunArgs(path: string, args: string): void {
  const store = load();
  const trimmed = args.trim();
  if (trimmed) store[keyOf(path)] = { args: trimmed, at: Date.now() };
  else delete store[keyOf(path)];
  // Oldest entries go first once the list is long.
  const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_FILES);
  save(Object.fromEntries(entries));
}

/**
 * Arguments go after the whole command; for a compile-then-run chain that is
 * the run step, which is where they belong. Typed by the user in shell syntax,
 * so they are not quoted again.
 */
export function withArgs(command: string, args: string): string {
  const trimmed = args.trim();
  return trimmed ? `${command} ${trimmed}` : command;
}
