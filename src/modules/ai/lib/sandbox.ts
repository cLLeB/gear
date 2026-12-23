// The AI's commands run so that they can change files in the project only.
// Off until the user turns it on. See src-tauri/src/modules/sandbox.rs.

import { IS_WINDOWS } from "@/lib/platform";
import { extraDirsOf } from "./extraDirs";
import { usePermissions } from "./permissions";

export interface SandboxSpec {
  root: string;
  network: boolean;
  gitDir: string | null;
  /** Folders outside the project it may change too. */
  extra: string[];
}

/** Windows has no way to cut off the network for one program without administrator rights. */
export const CAN_BLOCK_NETWORK = !IS_WINDOWS;

/** How this command is confined; null when it isn't. */
export function sandboxFor(root: string | null, gitDir: string | null, outside?: boolean): SandboxSpec | null {
  const { sandbox, sandboxNetwork } = usePermissions.getState();
  if (!sandbox || outside) return null;
  if (!root) throw new Error("The sandbox needs an open project folder");
  return { root, network: sandboxNetwork || !CAN_BLOCK_NETWORK, gitDir, extra: extraDirsOf(root) };
}

/** Says when a failure looks like the sandbox's doing, so the AI doesn't go hunting for another cause. */
export function sandboxNote(r: { exit_code: number | null; stdout: string; stderr: string }): string | undefined {
  if (r.exit_code === 0) return undefined;
  const text = `${r.stderr}\n${r.stdout}`;
  return /access(?: to the path .*)? is denied|permission denied|operation not permitted|read-only file system|EACCES|EPERM|EROFS|network is unreachable|could not resolve|ENOTFOUND|EAI_AGAIN|temporary failure in name resolution/i.test(text)
    ? `This ran in the user's sandbox: it can only change files in the project${CAN_BLOCK_NETWORK && !usePermissions.getState().sandboxNetwork ? ", and has no network" : ""}. If the command really needs more, run it again with outside_sandbox: true; the user is asked first.`
    : undefined;
}
