// Asks the AI to merge one conflict: both sides, the version they came from
// and the code around. It may decline, and the conflict then stays.

import { generateOneShot } from "@/modules/ai/lib/oneShot";
import type { ConflictBlock } from "@/modules/editor/lib/textTools/conflicts";

export interface MergeAsk {
  file: string;
  base: string | null;
  ours: string;
  theirs: string;
  oursLabel: string;
  theirsLabel: string;
  before: string;
  after: string;
}
export type MergeAnswer = { text: string } | { unsure: string };

const AROUND = 40;
const SYSTEM = `You resolve one git merge conflict. Work out what each side meant to change compared with the base, and write the version that keeps both intentions. Keep the file's style and indentation exactly. Don't invent code neither side has, beyond what joining them needs.
Answer with the lines that replace the whole conflict between <merged> and </merged>, nothing else inside, no fences. Empty means the lines go away.
When the two sides contradict each other and only the author can choose, answer instead with <unsure>one short sentence that says what has to be decided</unsure>.`;

/** The lines around a conflict, with other conflicts in them as they are. */
export function askFor(doc: string, b: ConflictBlock, base: string | null, where: Pick<MergeAsk, "file" | "oursLabel" | "theirsLabel">): MergeAsk {
  const before = doc.slice(0, b.from).split("\n").slice(-AROUND - 1).join("\n");
  const after = doc.slice(b.to).split("\n").slice(0, AROUND).join("\n");
  return { ...where, base: base ?? b.base, ours: b.current, theirs: b.incoming, before, after };
}

export function mergePrompt(a: MergeAsk): string {
  const part = (name: string, text: string, label = "") => `<${name}${label ? ` from="${label.replace(/"/g, "'")}"` : ""}>\n${text}</${name}>`;
  return [
    `File: ${a.file}`,
    part("before", a.before),
    a.base === null ? "" : part("base", a.base),
    part("ours", a.ours, a.oursLabel),
    part("theirs", a.theirs, a.theirsLabel),
    part("after", a.after),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function readMerge(reply: string): MergeAnswer {
  const unsure = /<unsure>([\s\S]*?)<\/unsure>/i.exec(reply);
  if (unsure) return { unsure: unsure[1].trim() || "The two sides contradict each other" };
  const m = /<merged>\r?\n?([\s\S]*)<\/merged>/i.exec(reply);
  if (!m) return { unsure: "The AI gave no usable answer" };
  let text = m[1].replace(/\r\n/g, "\n");
  const fence = /^\s*```[\w-]*\n([\s\S]*?)\n?```\s*$/.exec(text);
  if (fence) text = `${fence[1]}\n`;
  if (/^(<{7}|>{7}|={7}$)/m.test(text)) return { unsure: "The AI left conflict markers in its answer" };
  if (!text.trim()) return { text: "" };
  return { text: text.endsWith("\n") ? text : `${text}\n` };
}

export async function askMerge(a: MergeAsk): Promise<MergeAnswer> {
  return readMerge(await generateOneShot({ system: SYSTEM, prompt: mergePrompt(a), temperature: 0 }));
}
