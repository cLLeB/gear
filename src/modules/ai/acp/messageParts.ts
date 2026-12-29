// What the composer sent, split for display: attached text (files, terminal
// selections, run output) becomes chips; the words the user typed stay text.

export type SentAttachment = { name: string; text: string };

const BLOCK = /<(file|selection)\b([^>]*)>\n?([\s\S]*?)\n?<\/\1>\n*/g;

export function splitAttachments(text: string): { attachments: SentAttachment[]; rest: string } {
  const attachments: SentAttachment[] = [];
  // Notes are from Gear to the AI.
  const rest = text.replace(/<note>[\s\S]*?<\/note>\n*/g, "").replace(BLOCK, (_m, tag: string, attrs: string, body: string) => {
    const name = /\bname="([^"]*)"/.exec(attrs)?.[1] ?? (tag === "selection" ? `${/\bsource="([^"]*)"/.exec(attrs)?.[1] ?? "terminal"} selection` : "attachment");
    attachments.push({ name, text: body });
    return "";
  });
  return { attachments, rest: rest.trim() };
}

const fileName = (path: string) => path.replace(/\\/g, "/").split("/").pop() ?? path;

/** The open-file note the composer puts first, as a chip label, and the rest of the message. */
export function splitContextNote(text: string): { context: string | null; rest: string } {
  const m = /^\(I have (.+?) open(?: in the editor\.\)|, with lines? (\d+)(?:-(\d+))? selected:\))\n(?:(```|~~~~)\n[\s\S]*?\n\4\n)?\n?/.exec(text);
  if (!m) return { context: null, rest: text };
  const range = m[2] ? `:${m[2]}${m[3] ? `-${m[3]}` : ""}` : "";
  return { context: `${fileName(m[1])}${range}`, rest: text.slice(m[0].length) || text };
}

/**
 * A tool's output without the code fence the agent wraps it in ("```console
 * ... ```"): the panel already shows it as code. Output that is more than one
 * block stays as it is.
 */
export function unfence(text: string): string {
  const open = /^(`{3,}|~{3,})[\w-]*[ \t]*\r?\n/.exec(text);
  if (!open) return text;
  const fence = open[1];
  const body = text.slice(open[0].length).replace(/\r?\n?[ \t]*$/, "");
  const inner = body.endsWith(fence) ? body.slice(0, -fence.length).replace(/\r?\n$/, "") : body;
  return inner.split(/\r?\n/).some((l) => l.trimStart().startsWith(fence)) ? text : inner;
}
