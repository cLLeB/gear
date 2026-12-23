import { quickPick } from "@/modules/quick-pick";
import { explainLastCommandWithAi, fixLastCommandWithAi } from "../ai/explainFailure";
import { TERMINAL_ACTIONS } from "../actions/terminalActions";
import { takeNextCommand, useNextCommand } from "../ai/nextCommand";
import { formatDurationShort, useLastCommandStore } from "./lastCommandStore";

function runAction(id: string) {
  void TERMINAL_ACTIONS.find((a) => a.id === id)?.run();
}

/** The command the AI thinks comes next; a click puts it at the prompt. */
export function NextCommandPill() {
  const leaf = useLastCommandStore((s) => s.activeLeaf);
  const next = useNextCommand((s) => (leaf !== null ? s.byLeaf[leaf] : undefined));
  if (!next) return null;
  return (
    <button
      type="button"
      onClick={() => takeNextCommand()}
      title={`Next, maybe: ${next}\nClick to put it at the prompt`}
      className="flex max-w-56 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] text-primary transition-colors hover:bg-primary/20"
      data-next-command
    >
      <span>→</span>
      <span className="truncate font-mono">{next}</span>
    </button>
  );
}

/** Exit status and duration of the active pane's last command. */
export function LastCommandPill() {
  const last = useLastCommandStore((s) => (s.activeLeaf !== null ? s.byLeaf[s.activeLeaf] : undefined));
  if (!last) return null;
  const ok = last.exitCode === 0 || last.exitCode === null;
  const duration = last.durationMs !== null ? formatDurationShort(last.durationMs) : null;
  const onClick = async () => {
    const choice = await quickPick(
      [
        { label: "Rerun", value: "terminal.rerunLastCommand" },
        { label: "Copy command", value: "terminal.copyLastCommand" },
        { label: "Copy output", value: "terminal.copyLastOutput" },
        ...(ok ? [] : [{ label: "Fix it with AI", value: "fix", detail: "The agent reads the output and fixes the cause" }]),
        { label: ok ? "Ask AI about it" : "Ask AI why it failed", value: "ai" },
      ],
      { title: `$ ${last.command}`, placeholder: `${ok ? "succeeded" : `exit ${last.exitCode}`}${duration ? ` in ${duration}` : ""}` },
    );
    if (choice === "fix") fixLastCommandWithAi();
    else if (choice === "ai") explainLastCommandWithAi();
    else if (choice) runAction(choice);
  };
  return (
    <button
      type="button"
      onClick={() => void onClick()}
      title={`Last command: ${last.command}`}
      className={`flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors ${
        ok
          ? "bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400"
          : "bg-red-500/10 text-red-700 hover:bg-red-500/20 dark:text-red-400"
      }`}
    >
      <span>{ok ? "✓" : `✗ ${last.exitCode}`}</span>
      {duration ? <span className="opacity-80">{duration}</span> : null}
    </button>
  );
}
