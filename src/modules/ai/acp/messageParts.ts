// What the composer sent, split for display: attached text (files, terminal
// selections, run output) becomes chips; the words the user typed stay text.

export type SentAttachment = { name: string; text: string };

const BLOCK = /<(file|selection)\b([^>]*)>\n?([\s\S]*?)\n?<\/\1>\n*/g;

export function splitAttachments(text: string): { attachments: SentAttachment[]; rest: string } {
  const attachments: SentAttachment[] = [];
  const rest = text.replace(BLOCK, (_m, tag: string, attrs: string, body: string) => {
    const name = /\bname="([^"]*)"/.exec(attrs)?.[1] ?? (tag === "selection" ? `${/\bsource="([^"]*)"/.exec(attrs)?.[1] ?? "terminal"} selection` : "attachment");
    attachments.push({ name, text: body });
    return "";
  });
  return { attachments, rest: rest.trim() };
}
