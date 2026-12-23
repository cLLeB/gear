// Jupyter notebooks for the agent: cells as text instead of the file's JSON.

import { tool } from "ai";
import { z } from "zod";
import { newCellId, parseNotebook, serializeNotebook, type Notebook, type Output } from "@/modules/notebook/model";
import { native } from "../lib/native";
import { checkReadableCanonical, checkWritableCanonical } from "../lib/security";
import { newQueuedEditId, usePlanStore } from "../store/planStore";
import { asksFirst, resolvePath, type ToolContext } from "./context";

/** What a cell printed, without pictures and colours. */
export function outputText(outputs: readonly Output[], max = 1500): string {
  const text = outputs
    .map((o) => {
      if (o.output_type === "stream") return o.text;
      if (o.output_type === "error") return `${o.ename}: ${o.evalue}`;
      const plain = o.data["text/plain"];
      const t = Array.isArray(plain) ? plain.join("") : typeof plain === "string" ? plain : "";
      const picture = Object.keys(o.data).find((k) => k.startsWith("image/"));
      return [picture ? `[${picture}]` : "", t].filter(Boolean).join(" ");
    })
    .filter(Boolean)
    .join("\n")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal colours
    .replace(/\x1b\[[0-9;]*m/g, "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function editCells(nb: Notebook, change: { action: "replace" | "insert" | "delete"; index: number; type?: "code" | "markdown"; source?: string }): string | null {
  const { action, index } = change;
  const last = action === "insert" ? nb.cells.length : nb.cells.length - 1;
  if (index < 0 || index > last) return `there is no cell ${index}; the notebook has ${nb.cells.length}`;
  if (action === "delete") {
    nb.cells.splice(index, 1);
    return null;
  }
  if (change.source === undefined) return "give the cell's source";
  if (action === "insert") {
    nb.cells.splice(index, 0, { id: newCellId(), cell_type: change.type ?? "code", source: change.source, metadata: {}, outputs: [], execution_count: null });
    return null;
  }
  const cell = nb.cells[index];
  // What it printed belonged to the old code.
  nb.cells[index] = { ...cell, cell_type: change.type ?? cell.cell_type, source: change.source, outputs: [], execution_count: null };
  return null;
}

export function buildNotebookTools(ctx: ToolContext) {
  return {
    read_notebook: tool({
      description: "Read a Jupyter notebook (.ipynb) as numbered cells with what they printed. Use this instead of read_file for notebooks.",
      inputSchema: z.object({ path: z.string(), from: z.number().int().min(0).optional().describe("First cell to show.") }),
      execute: async ({ path, from = 0 }) => {
        const safety = await checkReadableCanonical(resolvePath(path, ctx.getCwd()), native.canonicalize);
        if (!safety.ok) return { error: safety.reason };
        try {
          const r = await native.readFile(safety.canonical);
          if (r.kind !== "text") return { error: "that isn't a notebook Gear can read", path: safety.canonical };
          const nb = parseNotebook(r.content);
          let room = 40_000;
          const cells: { cell: number; type: string; source: string; output?: string }[] = [];
          for (let i = from; i < nb.cells.length; i++) {
            const c = nb.cells[i];
            const output = outputText(c.outputs);
            room -= c.source.length + output.length;
            if (room < 0 && cells.length) return { path: safety.canonical, cells, total: nb.cells.length, next: i };
            cells.push({ cell: i, type: c.cell_type, source: c.source, ...(output ? { output } : {}) });
          }
          ctx.readCache.set(safety.canonical, { size: r.size, hash: -1 });
          return { path: safety.canonical, cells, total: nb.cells.length };
        } catch (e) {
          return { error: String(e), path: safety.canonical };
        }
      },
    }),
    edit_notebook: tool({
      description: "Change one cell of a Jupyter notebook: replace its source, insert a new cell before `index`, or delete it. Read the notebook first; numbers after an inserted or deleted cell shift.",
      inputSchema: z.object({
        path: z.string(),
        action: z.enum(["replace", "insert", "delete"]),
        index: z.number().int().min(0),
        type: z.enum(["code", "markdown"]).optional(),
        source: z.string().optional(),
      }),
      needsApproval: asksFirst("edit_notebook", ctx),
      execute: async ({ path, action, index, type, source }) => {
        const safety = await checkWritableCanonical(resolvePath(path, ctx.getCwd()), native.canonicalize);
        if (!safety.ok) return { error: safety.reason };
        const abs = safety.canonical;
        if (!ctx.readCache.has(abs)) return { error: "read it with read_notebook first", path: abs };
        try {
          const r = await native.readFile(abs);
          if (r.kind !== "text") return { error: "that isn't a notebook Gear can edit", path: abs };
          const nb = parseNotebook(r.content);
          const problem = editCells(nb, { action, index, type, source });
          if (problem) return { error: problem, path: abs };
          const text = serializeNotebook(nb);
          if (usePlanStore.getState().active) usePlanStore.getState().enqueue({ id: newQueuedEditId(), kind: "edit", path: abs, originalContent: r.content, proposedContent: text, isNewFile: false });
          else await native.writeFile(abs, text);
          return { ok: true, path: abs, cells: nb.cells.length };
        } catch (e) {
          return { error: String(e), path: abs };
        }
      },
    }),
  } as const;
}
