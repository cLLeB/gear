// What the model sees for an inline edit: the code to change (or the spot to
// write at), with some surrounding lines so the result fits in.

export const INLINE_SYSTEM =
  "You edit code inside the user's editor. Reply with only the code that replaces the marked region, in one code block: no explanation. Keep the indentation of the surrounding code, keep everything the user didn't ask to change identical, and don't repeat the context around the region.";

const CONTEXT_LINES = 60;

export type InlineTarget = {
  /** Start and end of the region, already widened to whole lines when editing. */
  from: number;
  to: number;
  /** True when nothing was selected: write new code at the cursor line. */
  insert: boolean;
};

/** Whole lines covering the selection; an empty selection targets the cursor line. */
export function targetFor(doc: string, selFrom: number, selTo: number): InlineTarget {
  const lineStart = (p: number) => doc.lastIndexOf("\n", p - 1) + 1;
  const lineEnd = (p: number) => {
    const i = doc.indexOf("\n", p);
    return i < 0 ? doc.length : i;
  };
  if (selFrom === selTo) {
    const from = lineStart(selFrom);
    const to = lineEnd(selFrom);
    // On a blank line write in its place; otherwise insert after the cursor's line.
    if (doc.slice(from, to).trim() === "") return { from, to, insert: true };
    return { from: to, to, insert: true };
  }
  // A selection ending at the start of a line doesn't include that line.
  const end = selTo > selFrom && doc[selTo - 1] === "\n" ? selTo - 1 : selTo;
  return { from: lineStart(selFrom), to: lineEnd(end), insert: false };
}

export function inlinePrompt(doc: string, t: InlineTarget, instruction: string, lang: string, file?: string): string {
  const before = doc.slice(0, t.from).split("\n").slice(-CONTEXT_LINES).join("\n");
  const after = doc.slice(t.to).split("\n").slice(0, CONTEXT_LINES).join("\n");
  const region = doc.slice(t.from, t.to);
  const head = `${file ? `File: ${file}\n` : ""}Language: ${lang || "plain text"}\n`;
  if (t.insert)
    return `${head}Write new code for: ${instruction}\n\nIt goes where <<<CURSOR>>> is:\n\`\`\`\n${before}${t.from > 0 && !before.endsWith("\n") && region === "" ? "\n" : ""}<<<CURSOR>>>${after.startsWith("\n") || after === "" ? "" : "\n"}${after}\n\`\`\`\nReply with only the new code.`;
  return `${head}Change: ${instruction}\n\nThe region to replace is between <<<START>>> and <<<END>>>:\n\`\`\`\n${before}<<<START>>>\n${region}\n<<<END>>>${after}\n\`\`\`\nReply with only the replacement for the region.`;
}

/** The model's code, without fences, ready to put in place of the region. */
export function replacementFrom(reply: string, t: InlineTarget, region: string): string {
  const m = /```[^\n]*\n([\s\S]*?)\n?```/.exec(reply);
  let code = (m ? m[1] : reply).replace(/<<<(START|END|CURSOR)>>>\n?/g, "");
  code = code.replace(/\s+$/, "");
  if (t.insert && t.from === t.to && region === "") return `\n${code}`; // after a non-blank line
  return code;
}
