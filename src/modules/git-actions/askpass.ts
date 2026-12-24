// Questions git and ssh ask while a command the user started runs. The backend
// (git/askpass.rs) sends them here one by one and waits for the answer.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";

export interface AskpassQuestion {
  id: number;
  kind: "text" | "secret" | "confirm";
  prompt: string;
  /** The command that asks, e.g. "git push". */
  what: string;
  again: boolean;
}

export const useAskpass = create<{ open: AskpassQuestion[] }>(() => ({ open: [] }));

const drop = (id: number) => useAskpass.setState((s) => ({ open: s.open.filter((q) => q.id !== id) }));

export function answerAskpass(id: number, answer: string | null, keep = false): void {
  drop(id);
  void invoke("askpass_answer", { id, answer, keep }).catch(() => {});
}

export function listenForAskpass(): () => void {
  const off = [
    listen<AskpassQuestion>("askpass:question", (e) => useAskpass.setState((s) => ({ open: [...s.open, e.payload] }))),
    // Answered, or the command gave up.
    listen<number>("askpass:over", (e) => drop(e.payload)),
  ];
  return () => {
    for (const o of off) void o.then((f) => f());
  };
}

export interface AskpassText {
  title: string;
  detail: string;
  hint?: string;
  field: string;
}

const host = (prompt: string) => /https?:\/\/(?:[^@/'"\s]*@)?([^/'"\s:]+)/.exec(prompt)?.[1] ?? null;

/** The question in words a person would use. */
export function describeAskpass(q: AskpassQuestion): AskpassText {
  const p = q.prompt;
  const where = host(p);
  if (q.kind === "confirm") {
    const name = /authenticity of host '([^'\s]+)/i.exec(p)?.[1];
    return { title: name ? `Connect to ${name} for the first time?` : "Connect to this server?", detail: p.replace(/\s*Are you sure you want to continue connecting.*$/is, "").trim(), hint: "Say yes only if you expect this server. Its key is remembered, and a change is reported next time.", field: "" };
  }
  const key = /passphrase for (?:key )?["']?([^"':]+(?::[\\/][^"':]+)?)/i.exec(p)?.[1];
  if (key) return { title: "Unlock your SSH key", detail: key.trim(), field: "Passphrase" };
  if (where && q.kind === "text") return { title: `Sign in to ${where}`, detail: `${q.what} needs your account.`, field: "User name" };
  if (where) {
    const user = /https?:\/\/([^@/'"\s]+)@/.exec(p)?.[1];
    return {
      title: `Sign in to ${where}`,
      detail: `${q.what} needs the password${user ? ` of ${decodeURIComponent(user)}` : ""}.`,
      hint: /^(?:github|gitlab|bitbucket)\./i.test(where) ? "This site takes an access token here, not your account password." : undefined,
      field: "Password or token",
    };
  }
  return { title: `${q.what} asks`, detail: p, field: q.kind === "secret" ? "Answer (hidden)" : "Answer" };
}
