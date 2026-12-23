// What the language servers know, for the agent: errors, where a name is
// defined and used, and a rename that reaches every file. Without a server for
// the language it falls back to a text search and says so.

import { tool } from "ai";
import { z } from "zod";
import { placesOf } from "@/modules/lsp/lib/peek";
import type { LspRawDiagnostic } from "@/modules/lsp/lib/client";
import { serverIsUp, withServersOf } from "@/modules/lsp/lib/sessionManager";
import type { LspSymbol } from "@/modules/lsp/lib/usageCounts";
import { fileUriToPath, pathToFileUri } from "@/modules/lsp/lib/uri";
import { applyChanges, editsByFile, type LspWorkspaceEdit, toChanges } from "@/modules/lsp/lib/workspaceEdit";
import { byFile, problemsText, useProblems } from "@/modules/problems/store";
import { parseSymbol, SYMBOL_GREP_PATTERN } from "@/modules/workspace/symbols";
import { editorFile, editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { displayPath } from "../lib/ambientContext";
import { native } from "../lib/native";
import { isInside } from "../lib/permissions";
import { checkReadableCanonical, checkWritableCanonical } from "../lib/security";
import { usePlanStore } from "../store/planStore";
import { asksFirst, resolvePath, type ToolContext } from "./context";

/** Language servers are chosen by file extension. */
const langIdForLsp = (path: string) => /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";

const MAX_PLACES = 60;
const SEVERITY: Record<number, string> = { 1: "error", 2: "warning", 3: "info", 4: "hint" };
const NO_SERVER = "No language server is running for this file (the user can turn one on in Settings → Language servers).";

export function diagnosticLines(list: readonly LspRawDiagnostic[], worst = 4): string[] {
  return [...list]
    .filter((d) => (d.severity ?? 1) <= worst)
    .sort((a, b) => (a.severity ?? 1) - (b.severity ?? 1) || a.range.start.line - b.range.start.line)
    .slice(0, 50)
    .map((d) => `${d.range.start.line + 1}:${d.range.start.character + 1} ${SEVERITY[d.severity ?? 1] ?? "error"}${d.code !== undefined && typeof d.code !== "object" ? ` ${d.code}` : ""}: ${d.message}`);
}

/** The zero-based place of `symbol` as a whole word: on `line` (1-based) when given, else its first. */
export function placeOf(text: string, symbol: string, line?: number): { line: number; character: number } | null {
  const lines = text.split(/\r\n|\r|\n/);
  const word = new RegExp(`(?<![\\w$])${symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`);
  if (line !== undefined) {
    // The model's line may be a little off.
    for (const d of [0, 1, -1, 2, -2]) {
      const m = word.exec(lines[line - 1 + d] ?? "");
      if (m) return { line: line - 1 + d, character: m.index };
    }
    return null;
  }
  const i = lines.findIndex((l) => word.test(l));
  return i < 0 ? null : { line: i, character: word.exec(lines[i])!.index };
}

const KINDS: Record<number, string> = { 2: "module", 5: "class", 6: "method", 7: "property", 8: "field", 9: "constructor", 10: "enum", 11: "interface", 12: "function", 13: "variable", 14: "constant", 22: "enum member", 23: "struct", 26: "type parameter" };

/** A file's outline, one indented line per declaration. */
export function outline(symbols: readonly LspSymbol[], depth = 0, out: string[] = []): string[] {
  for (const s of symbols) {
    if (out.length >= 300) break;
    // Locals inside functions are noise.
    if (depth > 0 && s.kind === 13) continue;
    const r = s.selectionRange ?? s.location?.range ?? s.range;
    out.push(`${"  ".repeat(depth)}${KINDS[s.kind] ?? "symbol"} ${s.name}${r ? ` :${r.start.line + 1}` : ""}`);
    if (s.children?.length) outline(s.children, depth + 1, out);
  }
  return out;
}

type Hover = { contents?: unknown } | null;
/** The words of a hover answer, in any of the shapes servers use. */
export function hoverText(h: Hover): string {
  const one = (c: unknown): string => (typeof c === "string" ? c : c && typeof c === "object" && "value" in c ? String((c as { value: unknown }).value) : "");
  const c = h?.contents;
  return (Array.isArray(c) ? c.map(one).filter(Boolean).join("\n\n") : one(c)).trim().slice(0, 6000);
}

async function sampleOf(path: string) {
  const langId = langIdForLsp(path);
  const r = await native.readFile(path);
  if (r.kind !== "text") throw new Error("that isn't a text file");
  return { path, langId, text: r.content };
}

/** Errors a running server reports right after the agent changed a file; null when none is running. */
export async function errorsAfterEdit(path: string): Promise<string[] | null> {
  try {
    const langId = langIdForLsp(path);
    if (!langId || !serverIsUp(path, langId)) return null;
    const { text } = await sampleOf(path);
    const [list] = await withServersOf([path], { path, langId, text }, (c) => c.freshDiagnostics(pathToFileUri(path), 2500), true);
    return list ? diagnosticLines(list, 1).slice(0, 12) : null;
  } catch {
    return null;
  }
}

export function buildCodeTools(ctx: ToolContext) {
  const readable = async (path: string) => {
    const safety = await checkReadableCanonical(resolvePath(path, ctx.getCwd()), native.canonicalize);
    if (!safety.ok) throw new Error(safety.reason);
    return safety.canonical;
  };
  const rel = (p: string) => displayPath(p, ctx.getWorkspaceRoot());

  /** `path:line: text` for each place, reading each file once. */
  async function show(places: { path: string; line: number }[]): Promise<string[]> {
    const texts = new Map<string, string[]>();
    const out: string[] = [];
    for (const p of places.slice(0, MAX_PLACES)) {
      if (!texts.has(p.path)) texts.set(p.path, await native.readFile(p.path).then((r) => (r.kind === "text" ? r.content.split(/\r?\n/) : []), () => []));
      out.push(`${rel(p.path)}:${p.line}: ${(texts.get(p.path)?.[p.line - 1] ?? "").trim().slice(0, 200)}`);
    }
    if (places.length > MAX_PLACES) out.push(`…and ${places.length - MAX_PLACES} more`);
    return out;
  }

  async function bySearch(kind: string, symbol: string): Promise<Record<string, unknown>> {
    const root = ctx.getWorkspaceRoot();
    if (!root) return { error: "no project folder is open" };
    const word = symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (kind === "references") {
      const r = await native.grep({ pattern: `\\b${word}\\b`, root, maxResults: 200 });
      return { places: await show(r.hits.map((h) => ({ path: h.path, line: h.line }))), note: "From a text search, so unrelated uses of the same name may be among them." };
    }
    const r = await native.grep({ pattern: SYMBOL_GREP_PATTERN, root, maxResults: 5000 });
    const want = symbol.toLowerCase();
    const all = r.hits.flatMap((h) => {
      const s = parseSymbol(h.text);
      return s ? [{ ...h, name: s.name }] : [];
    });
    const exact = all.filter((h) => h.name === symbol || h.name.split(/\s/)[0] === symbol);
    const hits = exact.length || kind !== "find" ? exact : all.filter((h) => h.name.toLowerCase().includes(want));
    return hits.length ? { places: await show(hits), note: "From a text search of declarations." } : { places: [], note: `No declaration of ${symbol} was found.` };
  }

  return {
    diagnostics: tool({
      description:
        "Errors and warnings without running a command. With `path`: that file, from its language server. Without: everything Gear currently knows about the project (open files, language servers, last checks). Use after edits and when the user mentions an error.",
      inputSchema: z.object({ path: z.string().optional() }),
      execute: async ({ path }) => {
        try {
          if (!path) {
            const text = problemsText(byFile(useProblems.getState()), ctx.getWorkspaceRoot(), 100);
            return text ? { problems: text } : { problems: "", note: "No known problems. Files that aren't open may not have been checked; run the project's own check to be sure." };
          }
          const abs = await readable(path);
          const s = await sampleOf(abs);
          if (s.langId) {
            const [list] = await withServersOf([abs], { ...s, langId: s.langId }, (c) => c.freshDiagnostics(pathToFileUri(abs), 10_000), true);
            if (list) return { path: abs, problems: diagnosticLines(list), ...(list.length ? {} : { note: "No problems." }) };
          }
          const known = byFile(useProblems.getState()).filter((f) => f.path.replace(/\\/g, "/").toLowerCase() === abs.replace(/\\/g, "/").toLowerCase());
          return { path: abs, problems: problemsText(known, ctx.getWorkspaceRoot()), note: `${NO_SERVER} Run the project's type checker or linter instead.` };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }),

    code_lookup: tool({
      description:
        "Precise code navigation from the language server: where a name is defined, everything that uses it, its type and docs, what implements it, or a file's outline. More exact than grep for these questions. `find` looks a declaration up by name across the project and needs no path.",
      inputSchema: z.object({
        kind: z.enum(["definition", "references", "type_definition", "implementations", "hover", "outline", "find"]),
        path: z.string().optional().describe("A file where the name appears; the file itself for outline."),
        symbol: z.string().optional().describe("The name, exactly as written."),
        line: z.number().int().min(1).optional().describe("1-based line the name is on, when it appears more than once."),
      }),
      execute: async ({ kind, path, symbol, line }) => {
        try {
          if (kind === "find") return symbol ? await bySearch("find", symbol) : { error: "give a symbol" };
          if (!path) return { error: "give a path" };
          const abs = await readable(path);
          const s = await sampleOf(abs);
          const uri = pathToFileUri(abs);
          if (kind !== "outline" && !symbol) return { error: "give a symbol" };
          const at = kind === "outline" ? { line: 0, character: 0 } : placeOf(s.text, symbol!, line);
          if (!at) return { error: `"${symbol}" isn't ${line ? `near line ${line}` : "in this file"}`, path: abs };
          const answers = s.langId
            ? await withServersOf(
                [abs],
                { ...s, langId: s.langId },
                async (c): Promise<Record<string, unknown> | null> => {
                  // A server that has only just started may still be loading the project.
                  if (kind === "outline") {
                    const list = await c.documentSymbols(uri);
                    return list?.length ? { path: abs, outline: outline(list).join("\n") } : null;
                  }
                  if (kind === "hover") {
                    const text = hoverText((await c.ask("textDocument/hover", uri, at)) as Hover);
                    return text ? { hover: text } : { hover: "", note: "The language server has nothing on it." };
                  }
                  const method = { definition: "definition", references: "references", type_definition: "typeDefinition", implementations: "implementation" }[kind];
                  const places = placesOf(await c.ask(`textDocument/${method}`, uri, at));
                  return { places: await show(places.flatMap((p) => (fileUriToPath(p.uri) ? [{ path: fileUriToPath(p.uri)!, line: p.range.start.line + 1 }] : []))), ...(places.length ? {} : { note: "None found." }) };
                },
                true,
              )
            : [];
          if (answers[0]) return answers[0];
          if (kind === "outline") {
            const lines = s.text.split(/\r?\n/).flatMap((t, i) => {
              const p = /^\s*(export|pub|public|private|protected|async|static|abstract|def|fn|func|function|class|interface|type|enum|struct|trait|impl|const|let)\b/.test(t) ? parseSymbol(t) : null;
              return p ? [`${/^\s*/.exec(t)![0].replace(/\t/g, "  ").slice(0, 8)}${p.kind} ${p.name} :${i + 1}`] : [];
            });
            return { path: abs, outline: lines.slice(0, 300).join("\n"), note: NO_SERVER };
          }
          if (kind === "definition" || kind === "references") {
            const r = await bySearch(kind, symbol!);
            return { ...r, note: `${NO_SERVER} ${String(r.note ?? "")}` };
          }
          return { error: `${NO_SERVER} Use grep and read_file.` };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }),

    rename_symbol: tool({
      description:
        "Rename a function, class, variable or type everywhere it is used, across files, with the language server. Use this instead of editing each use by hand. Needs a language server for the language.",
      inputSchema: z.object({
        path: z.string().describe("A file where the name appears."),
        symbol: z.string(),
        line: z.number().int().min(1).optional(),
        new_name: z.string(),
      }),
      needsApproval: asksFirst("rename_symbol", ctx),
      execute: async ({ path, symbol, line, new_name }) => {
        try {
          if (usePlanStore.getState().active) return { error: "Plan mode is on: queue the edits one by one with edit instead" };
          const abs = await readable(path);
          const s = await sampleOf(abs);
          const at = placeOf(s.text, symbol, line);
          if (!at) return { error: `"${symbol}" isn't ${line ? `near line ${line}` : "in this file"}`, path: abs };
          const answers = s.langId ? await withServersOf([abs], { ...s, langId: s.langId }, (c) => c.ask("textDocument/rename", pathToFileUri(abs), at, { newName: new_name }), true) : [];
          if (!s.langId || !answers.length) return { error: `${NO_SERVER} Find its uses with grep and edit them.` };
          const { files, fileOperations } = editsByFile((answers[0] ?? {}) as LspWorkspaceEdit);
          if (fileOperations) return { error: "the language server also wants to move files; rename it by hand" };
          if (!files.length) return { error: "the language server found nothing to rename there" };
          // Every file is read, checked and worked out before the first is written.
          const plan: { path: string; text: string; uses: number }[] = [];
          for (const f of files) {
            const safety = await checkWritableCanonical(f.path, native.canonicalize);
            if (!safety.ok) return { error: `${rel(f.path)}: ${safety.reason}. Nothing was changed.` };
            if (!isInside(f.path, ctx.getWorkspaceRoot())) return { error: `${f.path} is outside the project. Nothing was changed.` };
            const view = editorViewForPath(f.path);
            if (view && editorFile(view)?.isDirty()) return { error: `${rel(f.path)} has unsaved changes in the editor; ask the user to save it. Nothing was changed.` };
            const r = await native.readFile(f.path);
            if (r.kind !== "text") return { error: `${rel(f.path)} can't be edited. Nothing was changed.` };
            plan.push({ path: f.path, text: applyChanges(r.content, toChanges(r.content, f.edits)), uses: f.edits.length });
          }
          for (const p of plan) {
            await native.writeFile(p.path, p.text);
            // It has changed since the agent read it.
            ctx.readCache.delete(p.path);
          }
          return { ok: true, renamed: `${symbol} → ${new_name}`, files: plan.map((p) => `${rel(p.path)} (${p.uses})`) };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e) };
        }
      },
    }),
  } as const;
}
