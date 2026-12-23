// Looking at hooks: which there are, where they come from, and the yes that
// lets a project's own commands run.

import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { quickPick } from "@/modules/quick-pick";
import { approveHooks, type Hook, loadAgentSettings } from "./hooks";
import { native } from "./native";

const STARTER = `{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "echo 'runs after each edit; the event is JSON on stdin'" }]
      }
    ]
  },
  "permissions": { "deny": ["Read(./.env)", "Bash(git push:*)"] }
}
`;

export async function reviewHooks(): Promise<void> {
  const root = app().workspaceRoot();
  const s = await loadAgentSettings(root, true);
  for (const w of s.waiting) {
    const short = w.file.replace(s.home, "~");
    const pick = await quickPick(
      [
        { label: `Let ${w.hooks.length === 1 ? "this command" : `these ${w.hooks.length} commands`} run`, description: "whenever the AI gets to that moment", value: "yes" },
        { label: "Leave them off", value: "no" },
        { label: "Open the file", value: "open" },
        ...w.hooks.map((h, i) => ({ label: h.event, description: h.matcher || "every one", detail: h.command, wrap: true, value: `h${i}`, group: "They would run" })),
      ],
      { title: `Hooks in ${short}`, placeholder: "Only allow commands you understand" },
    );
    if (pick === "open") return app().openFile(w.file);
    if (pick !== "yes") continue;
    approveHooks(w.file, w.hooks);
    toast.success(`Hooks in ${short} are on`);
  }
  await loadAgentSettings(root, true);
}

export async function showHooks(): Promise<void> {
  const root = app().workspaceRoot();
  const s = await loadAgentSettings(root, true);
  const own = root ? `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/.gear/settings.json` : `${s.home}/.gear/settings.json`;
  const row = (h: Hook, waiting: boolean) => ({ label: h.command, description: `${h.matcher || "every one"}${waiting ? " · off until you allow it" : ""}`, detail: h.file.replace(s.home, "~"), value: `file:${h.file}`, group: h.event });
  const pick = await quickPick(
    [
      ...(s.waiting.length ? [{ label: "Review hooks that wait for your OK…", value: "review" }] : []),
      { label: "Edit hooks…", description: own.replace(s.home, "~"), value: "edit" },
      ...s.hooks.map((h) => row(h, false)),
      ...s.waiting.flatMap((w) => w.hooks.map((h) => row(h, true))),
    ],
    { title: s.hooks.length + s.waiting.length ? "Hooks: commands that run while the AI works" : "No hooks yet", placeholder: "Read from .gear and .claude settings, in this project and your home folder" },
  );
  if (pick === "review") return reviewHooks();
  if (pick === "edit") {
    if (!(await native.readFile(own).then(() => true, () => false))) {
      await native.createDir(own.replace(/\/[^/]+$/, "")).catch(() => {});
      await native.writeFile(own, STARTER, "user");
    }
    return app().openFile(own);
  }
  if (pick?.startsWith("file:")) app().openFile(pick.slice(5));
}
