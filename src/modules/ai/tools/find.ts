import { tool } from "ai";
import { z } from "zod";
import { matchGlob } from "@/lib/toolkit/glob";
import { indexOf } from "../search/codeIndex";
import { findDocs, searchDocs, useDocs } from "../search/docs";
import { useEmbedder } from "../search/embed";
import { hiddenFile } from "../lib/denyRules";
import { denyRulesFor, loadAgentSettings } from "../lib/hooks";
import type { ToolContext } from "./context";

const MOST = 1_800;
const clip = (t: string) => (t.length > MOST ? `${t.slice(0, MOST)}\n…` : t);

export function buildFindTools(ctx: ToolContext) {
  const sets = useDocs.getState().sets.map((d) => d.name);
  return {
    search_code: tool({
      description: `Find code in the workspace from a description in plain words, e.g. "where are uploads resized" or "retry after a failed payment". Returns the best passages with their file and lines. Use it first when you don't know what the code calls something; use grep for an exact string and code_lookup for a known name.${useEmbedder.getState().chosen ? "" : " It matches words and their forms, so include likely identifiers and synonyms."}`,
      inputSchema: z.object({
        query: z.string().min(2).describe("What the code does, in a sentence or a few words."),
        glob: z.string().optional().describe("Only in files matching this, relative to the root, e.g. 'src/**/*.ts'."),
        max_results: z.number().int().min(1).max(30).optional().describe("Default 10."),
      }),
      execute: async ({ query, glob, max_results }, { abortSignal }) => {
        const root = ctx.getWorkspaceRoot();
        if (!root) return { error: "no folder is open" };
        try {
          const index = indexOf(root);
          const settings = await loadAgentSettings(root);
          const rules = denyRulesFor(settings, root);
          index.hidden = rules.length ? (p) => hiddenFile(rules, `${root}/${p}`, settings.home) : () => false;
          const r = await index.search(query, max_results ?? 10, glob ? (p) => matchGlob(glob, p) : undefined, abortSignal);
          return {
            results: r.found.map((p) => ({ path: p.source, lines: `${p.from}-${p.to}`, text: clip(p.text) })),
            matched_by: r.meaning ? "meaning and words" : "words",
            ...(r.problem ? { note: `Searching by meaning failed: ${r.problem}` } : {}),
          };
        } catch (e) {
          return { error: e instanceof Error ? e.message : String(e) };
        }
      },
    }),
    ...(sets.length
      ? {
          search_docs: tool({
            description: `Search documentation the user has saved: ${sets.join(", ")}. Returns passages with the address of their page. Prefer it to web_search and to memory for these.`,
            inputSchema: z.object({ docs: z.string().describe("Which one, by name."), query: z.string().min(2), max_results: z.number().int().min(1).max(20).optional() }),
            execute: async ({ docs, query, max_results }) => {
              const set = findDocs(docs);
              if (!set) return { error: `There is no "${docs}". Saved: ${useDocs.getState().sets.map((d) => d.name).join(", ")}` };
              try {
                const found = await searchDocs(set, query, max_results ?? 6);
                return found.length ? { results: found.map((p) => ({ url: p.source, title: p.title, text: clip(p.text) })) } : { results: [], note: "Nothing matches; try other words, or web_fetch its site." };
              } catch (e) {
                return { error: e instanceof Error ? e.message : String(e) };
              }
            },
          }),
        }
      : {}),
  };
}
