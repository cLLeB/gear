// "Apply" on a code block in an AI reply: put the code into the open file,
// reviewed as an inline diff. With a selection the code replaces it; without
// one the model merges the snippet into the file where it belongs.

import { toast } from "sonner";
import { generateOneShot, oneShotUnavailableReason } from "@/modules/ai/lib/oneShot";
import { getActiveEditor } from "@/modules/editor/lib/activeEditor";
import { applyAndReview } from "./inlineEdit";

const MAX_LINES = 1500;

export const APPLY_SYSTEM =
  "You merge a code snippet into a file. Return the complete updated file in one code block and nothing else: replace the code the snippet is a new version of, or add it where it belongs. Keep everything else exactly as it was, including formatting and comments. Treat comments like '... existing code ...' in the snippet as the file's unchanged code.";

export function applyPrompt(file: string, lang: string, doc: string, code: string): string {
  return `File: ${file}\nLanguage: ${lang || "plain text"}\n\nThe file:\n\`\`\`\n${doc}\n\`\`\`\n\nThe snippet to apply:\n\`\`\`\n${code}\n\`\`\``;
}

/** The file from the model's reply: the largest fenced block, or the whole reply. */
export function fileFromReply(reply: string): string {
  const blocks = [...reply.matchAll(/```[^\n]*\n([\s\S]*?)\n?```/g)].map((m) => m[1]);
  const body = blocks.length ? blocks.reduce((a, b) => (b.length > a.length ? b : a)) : reply;
  return body.endsWith("\n") ? body : `${body}\n`;
}

export async function applyCodeToEditor(code: string): Promise<void> {
  const ed = getActiveEditor();
  if (!ed) return void toast.info("Open the file to apply this to, then press Apply again");
  const { view } = ed;
  const name = ed.path?.replace(/\\/g, "/").split("/").pop() ?? "this file";
  const sel = view.state.selection.main;
  if (!sel.empty) {
    applyAndReview(view, sel.from, sel.to, code, `Applied to the selection in ${name}`);
    return;
  }
  const doc = view.state.doc.toString();
  if (view.state.doc.lines > MAX_LINES) return void toast.info(`${name} is long: select the part to replace, then press Apply`);
  const why = oneShotUnavailableReason();
  if (why) return void toast.error("AI is not configured", { description: why });
  const t = toast.loading(`Applying to ${name}…`);
  try {
    const reply = await generateOneShot({ system: APPLY_SYSTEM, prompt: applyPrompt(name, ed.languageId, doc, code), maxOutputTokens: 16000, temperature: 0 });
    // The user may have kept typing; merging into stale text would undo that.
    if (view.state.doc.toString() !== doc) return void toast.info("The file changed while applying. Press Apply again.");
    const next = fileFromReply(reply);
    const keepTrailing = doc.endsWith("\n") ? next : next.replace(/\n$/, "");
    if (keepTrailing === doc) return void toast.info("That code is already in the file");
    applyAndReview(view, 0, doc.length, keepTrailing, `Applied to ${name}`);
  } catch (e) {
    toast.error("Apply failed", { description: e instanceof Error ? e.message : String(e) });
  } finally {
    toast.dismiss(t);
  }
}
