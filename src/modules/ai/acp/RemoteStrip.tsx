// A Claude Code chat carried on from claude.ai/code or the Claude app as
// well (Claude Code's Remote Control): its link, as a code to scan with the
// phone, while it's on.

import { Copy01Icon, QrCodeIcon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { encodeQr, toSvg } from "@/modules/qrcode/qr";
import { useAcpStore } from "./store";

/** The link as a QR code; null when it doesn't fit one. */
export function qrSvg(url: string): string | null {
  const qr = encodeQr(url, "M");
  return qr ? toSvg(qr, { border: 2 }) : null;
}

/** Above the message box while Remote Control is on, or about to be. */
export function RemoteStrip() {
  const remote = useAcpStore((s) => s.remote);
  const [showCode, setShowCode] = useState(true);
  const svg = useMemo(() => (remote && remote !== "soon" ? qrSvg(remote) : null), [remote]);
  if (!remote) return null;
  const off = () => void useAcpStore.getState().remoteControl(false);
  const link = "shrink-0 underline underline-offset-2 hover:text-foreground";
  if (remote === "soon")
    return (
      <div className="mx-2 mb-2 flex items-center gap-2 rounded-xl border border-border/60 bg-card/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground" data-acp-remote="soon">
        <HugeiconsIcon icon={SmartPhone01Icon} size={12} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">Opens on your phone once this turn is done</span>
        <button type="button" className={link} onClick={off}>
          Cancel
        </button>
      </div>
    );
  return (
    <div className="mx-2 mb-2 flex flex-col gap-2 rounded-xl border border-primary/30 bg-card/60 px-2.5 py-1.5 text-[11.5px] text-muted-foreground" data-acp-remote="on">
      <div className="flex items-center gap-2">
        <HugeiconsIcon icon={SmartPhone01Icon} size={12} className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate" title={remote}>
          Also on your phone and claude.ai/code
        </span>
        <button type="button" className="shrink-0 rounded p-0.5 hover:text-foreground" aria-label={showCode ? "Hide the code" : "Show the code to scan"} title={showCode ? "Hide the code" : "Show the code to scan"} onClick={() => setShowCode(!showCode)} data-acp-remote-qr-toggle>
          <HugeiconsIcon icon={QrCodeIcon} size={12} />
        </button>
        <button type="button" className="shrink-0 rounded p-0.5 hover:text-foreground" aria-label="Copy the link" title="Copy the link" onClick={() => void navigator.clipboard.writeText(remote).then(() => toast.success("Link copied"))}>
          <HugeiconsIcon icon={Copy01Icon} size={12} />
        </button>
        <button type="button" className={link} onClick={() => void openUrl(remote).catch(() => toast.error("Couldn't open the link"))}>
          Open
        </button>
        <button type="button" className={link} onClick={off} data-acp-remote-off>
          Turn off
        </button>
      </div>
      {showCode && svg && (
        <div className="flex items-center gap-3 pb-1">
          <div className="size-28 shrink-0 rounded-md bg-white p-1 [&>svg]:size-full" data-acp-remote-qr dangerouslySetInnerHTML={{ __html: svg }} />
          <span className="text-[11px] leading-snug">Scan it with your phone's camera to carry on in the Claude app. Messages sent there show here too.</span>
        </div>
      )}
    </div>
  );
}
