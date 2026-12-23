import { Cancel01Icon, CheckmarkCircle02Icon, CancelCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect } from "react";
import { toast } from "sonner";
import { app } from "@/app/appBridge";
import { Spinner } from "@/components/ui/spinner";
import { openTextViewer } from "@/modules/compare/CompareDialog";
import { inputBox, quickPick } from "@/modules/quick-pick";
import { checkFor, dismissCheck, keepTrying, MAX_ATTEMPTS, setCheck, useAutoCheck } from "../lib/autoCheck";
import { detectChecks } from "../lib/checkCommands";
import { native } from "../lib/native";

/** Choose what runs after an AI edits this project, or turn it off. */
export async function chooseCheck(): Promise<void> {
  const root = app().workspaceRoot();
  if (!root) return void toast.error("Open a folder first");
  const [entries, pkg] = await Promise.all([native.readDirAll(root).catch(() => []), native.readFile(`${root}/package.json`).then((r) => (r.kind === "text" ? r.content : null), () => null)]);
  const now = checkFor(root);
  const found = detectChecks(entries.map((e) => e.name), pkg);
  const pick = await quickPick<string>(
    [
      ...(now ? [{ label: "Turn off", description: `now: ${now}`, value: "off" }] : []),
      ...found.map((c) => ({ label: c.command, description: c.command === now ? "in use" : c.why, value: `run:${c.command}` })),
      { label: "Another command…", value: "own" },
    ],
    { title: "Check after AI edits", placeholder: "Runs when any AI finishes changing files; failures go back to it to fix" },
  );
  if (!pick) return;
  if (pick === "off") {
    setCheck(root, null);
    return void toast.info("AI edits are no longer checked here");
  }
  const command = pick === "own" ? await inputBox({ title: "Command to run after AI edits", placeholder: "e.g. npm test", value: now ?? "" }) : pick.slice(4);
  if (!command?.trim()) return;
  setCheck(root, command);
  toast.success(`After AI edits: ${command.trim()}`, { description: `If it fails, the AI gets the output and tries again, up to ${MAX_ATTEMPTS} times.` });
}

/** What the check is doing, above the composer. */
export function CheckStrip() {
  const status = useAutoCheck((s) => s.status);
  useEffect(() => {
    if (status.state !== "passed") return;
    const t = setTimeout(dismissCheck, 6000);
    return () => clearTimeout(t);
  }, [status]);
  if (status.state === "idle") return null;
  const link = "shrink-0 underline underline-offset-2 hover:text-foreground";
  return (
    <div className="mx-2 mb-2 flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground" data-ai-check={status.state}>
      {status.state === "running" ? <Spinner className="size-3" /> : <HugeiconsIcon icon={status.state === "passed" ? CheckmarkCircle02Icon : CancelCircleIcon} size={13} className={status.state === "passed" ? "shrink-0 text-emerald-500" : "shrink-0 text-red-500"} />}
      <span className="min-w-0 flex-1 truncate">
        {status.state === "running" ? "Checking" : status.state === "passed" ? "Passed" : status.gaveUp ? `Still failing after ${MAX_ATTEMPTS} tries` : "Failed, sent back to fix"}: <span className="font-mono">{status.command}</span>
      </span>
      {status.state === "failed" && (
        <button type="button" className={link} onClick={() => openTextViewer(status.command, status.output)}>
          Output
        </button>
      )}
      {status.state === "failed" && status.gaveUp && (
        <button type="button" className={link} onClick={keepTrying}>
          Keep trying
        </button>
      )}
      <button type="button" aria-label="Dismiss" title={status.state === "running" ? "Ignore the result" : "Dismiss"} onClick={dismissCheck} className="shrink-0 rounded p-0.5 hover:text-foreground">
        <HugeiconsIcon icon={Cancel01Icon} size={11} />
      </button>
    </div>
  );
}
