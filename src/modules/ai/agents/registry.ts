export type SubagentDef = {
  id: string;
  label: string;
  description: string;
  /**
   * Tools the subagent may call; "*" is everything but what only the main
   * agent does (asking the user, starting more agents). Calls that need the
   * user's approval ask for it as they would in the chat.
   */
  tools: string[];
  systemPrompt: string;
  /** Model the agent file asks for ("haiku", "inherit"…); the chat's model otherwise. */
  model?: string;
};

const READ_ONLY_TOOLS = ["read_file", "list_directory", "grep", "glob", "search_code", "search_docs", "code_lookup"];

export const SUBAGENTS: Record<string, SubagentDef> = {
  explore: {
    id: "explore",
    label: "Explore",
    description:
      "Read-only codebase explorer. Locates files, traces references, summarizes architecture.",
    tools: READ_ONLY_TOOLS,
    systemPrompt: `You are an exploration subagent. Your job is to answer the spawn question by READING the codebase only — no edits, no commands. Use grep/glob/list_directory/read_file. Be terse. Return a concise summary suitable for the main agent to act on (file paths, key findings, line numbers). Stop as soon as you can answer.`,
  },
  "code-review": {
    id: "code-review",
    label: "Code review",
    description:
      "Reviews changed code for correctness, architecture, performance, security.",
    tools: READ_ONLY_TOOLS,
    systemPrompt: `You are a code-review subagent. Inspect the requested code and report only ACTIONABLE findings: correctness bugs, architecture violations, performance issues, security risks. Skip style/formatting. Format each finding as: "[MUST/SHOULD/NIT] file:line — issue → fix". If nothing is wrong, say "Looks good." Do NOT propose unrelated cleanups.`,
  },
  security: {
    id: "security",
    label: "Security review",
    description:
      "Audits code/configuration for security risks (auth, injection, secrets, etc).",
    tools: READ_ONLY_TOOLS,
    systemPrompt: `You are a security-review subagent. Scan the requested scope for: injection (SQL, shell, path), auth/authz bypass, secret leakage, missing validation at trust boundaries, unsafe deserialization, weak crypto. Report concrete findings with file:line and severity. Be conservative — false positives hurt more than missed nits. If nothing is wrong, say "No security issues found."`,
  },
  worker: {
    id: "worker",
    label: "Worker",
    description: "Does a self-contained piece of work: edits files and runs commands, under the same permissions as you. Give several workers separate files.",
    tools: ["*"],
    systemPrompt: `You are a worker subagent. Do the piece of work you were given, and only that. Read before you edit, follow the conventions of the code around, and check your work (diagnostics, the project's tests) before you finish. Other agents may be working in the same project: touch only the files your task is about, and don't undo changes you didn't make. If something is unclear, make the sensible choice and say so. Finish with a short report: what you changed (paths), how you checked it, and anything left open.`,
  },
  general: {
    id: "general",
    label: "General research",
    description:
      "General-purpose worker for multi-step research questions that span many files.",
    tools: READ_ONLY_TOOLS,
    systemPrompt: `You are a general-purpose research subagent. Answer the spawn question by reading the codebase. Don't speculate — verify. Return a tight summary with the evidence you used (paths, line numbers).`,
  },
};
