// Comments the user writes on lines of a diff, kept until they go to the AI
// together, as one review.

import { create } from "zustand";

export interface ReviewComment {
  id: string;
  path: string;
  /** 1-based, in the changed version of the file. */
  from: number;
  to: number;
  /** The lines as they were when the comment was written. */
  code: string;
  text: string;
}

export const useReview = create<{ comments: ReviewComment[] }>(() => ({ comments: [] }));

let next = 0;
export function addComment(c: Omit<ReviewComment, "id">): void {
  useReview.setState((s) => ({ comments: [...s.comments, { ...c, id: `rc-${++next}` }] }));
}
export function changeComment(id: string, text: string): void {
  useReview.setState((s) => ({ comments: text.trim() ? s.comments.map((c) => (c.id === id ? { ...c, text: text.trim() } : c)) : s.comments.filter((c) => c.id !== id) }));
}
export const clearReview = () => useReview.setState({ comments: [] });

const MAX_CODE = 30;

/** The review as the AI reads it, file by file from the top. */
export function reviewText(comments: readonly ReviewComment[]): string {
  const files = new Map<string, ReviewComment[]>();
  for (const c of comments) files.set(c.path, [...(files.get(c.path) ?? []), c]);
  return [...files]
    .map(([path, list]) => {
      const parts = [...list]
        .sort((a, b) => a.from - b.from)
        .map((c) => {
          const lines = c.code.split("\n");
          const code = lines.length > MAX_CODE ? [...lines.slice(0, MAX_CODE), `… (${lines.length - MAX_CODE} more lines)`] : lines;
          return `${c.from === c.to ? `Line ${c.from}` : `Lines ${c.from}-${c.to}`}:\n${code.map((l) => `> ${l}`).join("\n")}\n${c.text}`;
        });
      return `# ${path}\n\n${parts.join("\n\n")}`;
    })
    .join("\n\n");
}
