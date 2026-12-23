// The snippets on offer: the project's (.vscode/*.code-snippets), your own
// from Settings, those of VS Code and its relatives on this machine, and a
// few built in. Typed prefixes complete like any word, or expand with Tab.

import { type Completion, type CompletionContext, type CompletionResult, completionStatus, type CompletionSource } from "@codemirror/autocomplete";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { create } from "zustand";
import { app } from "@/app/appBridge";
import { native } from "@/modules/ai/lib/native";
import { getFeature } from "@/modules/settings/useFeature";
import { findEditors } from "@/modules/vscode/paths";
import { langFamily } from "../textTools/codeTools";
import { insertBody } from "./insert";
import { parseSnippetFile, type Snippet, type Vars } from "./parse";

const BUILTIN: { name: string; lang?: string; prefix: string; body: string }[] = [
  { name: "React component", lang: "js", prefix: "rfc", body: "export function ${1:Component}(${2:props}) {\n\treturn <div>${3}</div>;\n}\n" },
  { name: "useEffect", lang: "js", prefix: "uef", body: "useEffect(() => {\n\t${1}\n\treturn () => {${2}};\n}, [${3}]);" },
  { name: "Vitest test", lang: "js", prefix: "desc", body: 'describe("${1:subject}", () => {\n\tit("${2:does something}", () => {\n\t\texpect(${3}).toBe(${4});\n\t});\n});' },
  { name: "async function", lang: "js", prefix: "afn", body: "async function ${1:name}(${2}) {\n\t${3}\n}" },
  { name: "console.log", lang: "js", prefix: "clg", body: "console.log(${1});" },
  { name: "Python main guard", lang: "py", prefix: "ifmain", body: 'def main() -> None:\n\t${1:pass}\n\n\nif __name__ == "__main__":\n\tmain()\n' },
  { name: "Python dataclass", lang: "py", prefix: "dcl", body: "@dataclass\nclass ${1:Name}:\n\t${2:field}: ${3:str}\n" },
  { name: "Rust test module", lang: "rs", prefix: "tmod", body: "#[cfg(test)]\nmod tests {\n\tuse super::*;\n\n\t#[test]\n\tfn ${1:works}() {\n\t\t${2}\n\t}\n}" },
  { name: "Go error check", lang: "go", prefix: "iferr", body: "if err != nil {\n\treturn ${1:nil, }err\n}" },
  { name: "Go table test", lang: "go", prefix: "tdt", body: 'func Test${1:Name}(t *testing.T) {\n\ttests := []struct {\n\t\tname string\n\t\t${2}\n\t}{\n\t\t{name: "${3}"},\n\t}\n\tfor _, tt := range tests {\n\t\tt.Run(tt.name, func(t *testing.T) {\n\t\t\t${4}\n\t\t})\n\t}\n}' },
  { name: "Bash strict header", lang: "sh", prefix: "strict", body: "#!/usr/bin/env bash\nset -euo pipefail\nIFS=$'\\\\n\\\\t'\n\n${1}" },
  { name: "Markdown details", prefix: "details", body: "<details>\n<summary>${1:Summary}</summary>\n\n${2}\n\n</details>" },
  { name: "TODO with date", prefix: "tododate", body: "TODO(${1:me}, ${CURRENT_YEAR}-${CURRENT_MONTH}-${CURRENT_DATE}): ${2}" },
];

type Entry = Snippet & { lang?: string };

const useFiles = create<{ root: string | null; loaded: boolean; list: Snippet[] }>(() => ({ root: null, loaded: false, list: [] }));

async function readAll(dir: string, names: readonly string[], from: string): Promise<Snippet[]> {
  const out = await Promise.all(names.map((n) => native.readFile(`${dir}/${n}`).then((r) => (r.kind === "text" ? parseSnippetFile(r.content, n, from) : []), () => [])));
  return out.flat();
}
const namesIn = (dir: string) => native.readDirAll(dir).then((l) => l.map((e) => e.name), () => [] as string[]);

let run = 0;
export async function loadSnippets(root = app().workspaceRoot()): Promise<void> {
  const mine = ++run;
  const project = root ? await namesIn(`${root}/.vscode`).then((n) => readAll(`${root}/.vscode`, n.filter((x) => x.endsWith(".code-snippets")), "this project")) : [];
  const editors = await findEditors();
  const personal = await Promise.all(editors.map(async (e) => readAll(`${e.user}/snippets`, (await namesIn(`${e.user}/snippets`)).filter((x) => /\.(json|code-snippets)$/.test(x)), e.name)));
  if (mine === run) useFiles.setState({ root, loaded: true, list: [...project, ...personal.flat()] });
}

// The project's folder can change, and its files be edited here.
function keepFresh(): void {
  const { loaded, root } = useFiles.getState();
  if (!loaded || root !== app().workspaceRoot()) {
    useFiles.setState({ loaded: true, root: app().workspaceRoot() });
    void loadSnippets();
  }
}
if (typeof window !== "undefined")
  window.addEventListener("gear:file-saved", (e) => {
    if (/snippets/i.test((e as CustomEvent<{ path?: string }>).detail?.path ?? "")) void loadSnippets();
  });

function own(): Entry[] {
  try {
    const list = JSON.parse(getFeature("editor.snippets") || "[]") as unknown;
    return (Array.isArray(list) ? list : []).flatMap((s: { name?: unknown; body?: unknown; lang?: unknown; prefix?: unknown } | null) =>
      typeof s?.name === "string" && typeof s.body === "string" ? [{ name: s.name, body: s.body, lang: typeof s.lang === "string" ? s.lang : undefined, prefixes: typeof s.prefix === "string" ? [s.prefix] : [], languages: [], from: "your snippets" }] : [],
    );
  } catch {
    return [];
  }
}

const BY_EXT: Record<string, string> = { tsx: "typescriptreact", jsx: "javascriptreact", vue: "vue", svelte: "svelte", mdx: "mdx", bat: "bat", cmd: "bat", dart: "dart", zig: "zig", tex: "latex", less: "less" };
const BY_ID: Record<string, string> = { shell: "shellscript", viml: "vim" };
/** What VS Code calls this file's language. */
export const vscodeLanguage = (path: string, languageId: string) => BY_EXT[/\.(\w+)$/.exec(path)?.[1].toLowerCase() ?? ""] ?? BY_ID[languageId] ?? languageId;

export function snippetsFor(path: string, languageId: string): Entry[] {
  keepFresh();
  const family = langFamily(languageId, path);
  const vs = vscodeLanguage(path, languageId);
  const builtin = BUILTIN.map((b): Entry => ({ name: b.name, body: b.body, lang: b.lang, prefixes: [b.prefix], languages: [], from: "built in" }));
  const all: Entry[] = [...own(), ...useFiles.getState().list, ...builtin];
  return all.filter((s) => (!s.lang || s.lang === family || s.lang === languageId) && (!s.languages.length || s.languages.includes(vs)));
}

const pad = (n: number) => String(n).padStart(2, "0");
export function variables(path: string, view: Pick<EditorView, "state">, at: number, selected: string, d = new Date()): Vars {
  const file = path.split(/[\\/]/).pop() ?? "";
  const root = app().workspaceRoot();
  const line = view.state.doc.lineAt(at);
  const say = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", o);
  const comment = view.state.languageDataAt<{ line?: string; block?: { open: string; close: string } }>("commentTokens", at)[0];
  return {
    TM_FILENAME: file,
    TM_FILENAME_BASE: file.replace(/\.[^.]+$/, ""),
    TM_FILEPATH: path,
    TM_DIRECTORY: path.replace(/[\\/][^\\/]*$/, ""),
    RELATIVE_FILEPATH: root && path.startsWith(root) ? path.slice(root.length + 1) : path,
    WORKSPACE_NAME: root?.split(/[\\/]/).filter(Boolean).pop() ?? "",
    WORKSPACE_FOLDER: root ?? "",
    TM_SELECTED_TEXT: selected,
    SELECTION: selected,
    TM_CURRENT_LINE: line.text,
    TM_CURRENT_WORD: view.state.wordAt(at) ? view.state.sliceDoc(view.state.wordAt(at)?.from, view.state.wordAt(at)?.to) : "",
    TM_LINE_INDEX: String(line.number - 1),
    TM_LINE_NUMBER: String(line.number),
    CURRENT_YEAR: String(d.getFullYear()),
    CURRENT_YEAR_SHORT: String(d.getFullYear()).slice(2),
    CURRENT_MONTH: pad(d.getMonth() + 1),
    CURRENT_MONTH_NAME: say({ month: "long" }),
    CURRENT_MONTH_NAME_SHORT: say({ month: "short" }),
    CURRENT_DATE: pad(d.getDate()),
    CURRENT_DAY_NAME: say({ weekday: "long" }),
    CURRENT_DAY_NAME_SHORT: say({ weekday: "short" }),
    CURRENT_HOUR: pad(d.getHours()),
    CURRENT_MINUTE: pad(d.getMinutes()),
    CURRENT_SECOND: pad(d.getSeconds()),
    CURRENT_SECONDS_UNIX: String(Math.floor(d.getTime() / 1000)),
    UUID: crypto.randomUUID(),
    RANDOM: String(Math.floor(Math.random() * 1e6)).padStart(6, "0"),
    RANDOM_HEX: Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0"),
    LINE_COMMENT: comment?.line ?? "//",
    BLOCK_COMMENT_START: comment?.block?.open ?? "/*",
    BLOCK_COMMENT_END: comment?.block?.close ?? "*/",
  };
}

export function insertSnippet(view: EditorView, s: Pick<Snippet, "body">, path: string, from: number, to: number, selected = ""): void {
  insertBody(view, s.body, variables(path, view, from, selected), from, to);
}

/** Everything typed since the last space: prefixes can hold "!", "-" and the like. */
export function typedPrefix(before: string, prefixes: readonly string[]): string | null {
  let best: string | null = null;
  for (const p of prefixes) {
    if (!before.endsWith(p) || (best && best.length >= p.length)) continue;
    // "log" doesn't expand inside "catalog".
    if (/^\w/.test(p) && /[\w$.]$/.test(before.slice(0, -p.length))) continue;
    best = p;
  }
  return best;
}

export function snippetSource(getPath: () => string, getLanguage: () => string): CompletionSource {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[\w$!@#-]+/);
    if (!word || (word.text.length < 2 && !context.explicit)) return null;
    // After a dot come members, not snippets.
    if (context.state.sliceDoc(word.from - 1, word.from) === ".") return null;
    const typed = word.text.toLowerCase();
    const options = snippetsFor(getPath(), getLanguage()).flatMap((s) =>
      s.prefixes
        .filter((p) => p.toLowerCase().startsWith(typed))
        .map((p): Completion => ({
          label: p,
          detail: s.name,
          type: "snippet",
          boost: p.toLowerCase() === typed ? 5 : -1,
          info: () => Object.assign(document.createElement("pre"), { textContent: s.body.replace(/\$\{\d+:([^{}]*)\}/g, "$1").replace(/\$\{?\d+\}?/g, "").slice(0, 600), className: "cm-snippet-info" }),
          apply: (view, _c, from, to) => insertSnippet(view, s, getPath(), from, to),
        })),
    );
    return options.length ? { from: word.from, options, validFor: /^[\w$!@#-]*$/ } : null;
  };
}

/** The language server extension has a fixed list of completion sources: put these in its place. */
export function setOverride(extension: unknown, sources: readonly CompletionSource[]): boolean {
  if (Array.isArray(extension)) return extension.some((e) => setOverride(e, sources));
  const v = (extension as { value?: { override?: unknown } } | null)?.value?.override;
  if (!Array.isArray(v)) return false;
  v.splice(0, v.length, ...sources);
  return true;
}

export function snippets(getPath: () => string, getLanguage: () => string): Extension {
  const source = snippetSource(getPath, getLanguage);
  // Ready before the first word is typed.
  if (typeof window !== "undefined") setTimeout(keepFresh, 0);
  return [
    EditorState.languageData.of(() => [{ autocomplete: source }]),
    // Above plain indenting, below AI suggestions and an open snippet's own Tab.
    Prec.high(
      keymap.of([
        {
          key: "Tab",
          run: (view) => {
            const { main, ranges } = view.state.selection;
            if (!main.empty || ranges.length > 1 || view.state.readOnly || completionStatus(view.state) === "active") return false;
            const line = view.state.doc.lineAt(main.head);
            const before = line.text.slice(0, main.head - line.from);
            if (!before.trim()) return false;
            const all = snippetsFor(getPath(), getLanguage());
            const p = typedPrefix(before, all.flatMap((s) => s.prefixes));
            const s = p && all.find((x) => x.prefixes.includes(p));
            if (!s) return false;
            insertSnippet(view, s, getPath(), main.head - p.length, main.head);
            return true;
          },
        },
      ]),
    ),
  ];
}
