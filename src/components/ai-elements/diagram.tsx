import { CodeIcon, CopyIcon, Download01Icon, EyeIcon, FullscreenIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ComponentProps, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Shimmer } from "./shimmer";

let engine: Promise<typeof import("mermaid").default> | null = null;
let theme = "";

/** Draws one at a time: the library keeps its settings to itself. */
let queue: Promise<unknown> = Promise.resolve();
function draw(id: string, code: string, dark: boolean): Promise<string> {
  const run = async () => {
    engine ??= import("mermaid").then((m) => m.default);
    const mermaid = await engine;
    const wanted = dark ? "dark" : "neutral";
    if (theme !== wanted) {
      // "strict": labels are text, and nothing in a diagram can be clicked.
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: wanted, fontFamily: "inherit", suppressErrorRendering: true });
      theme = wanted;
    }
    return (await mermaid.render(id, code)).svg;
  };
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

function useDark(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const seen = new MutationObserver(() => setDark(document.documentElement.classList.contains("dark")));
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => seen.disconnect();
  }, []);
  return dark;
}

function Tool({ icon, label, onClick }: { icon: ComponentProps<typeof HugeiconsIcon>["icon"]; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
      <HugeiconsIcon icon={icon} size={12} strokeWidth={1.75} />
    </button>
  );
}

/** A Mermaid diagram the model wrote, drawn. What can't be drawn is shown as the text it is. */
export function Diagram({ code, waiting }: { code: string; waiting: boolean }) {
  const id = `diagram-${useId().replace(/[^\w-]/g, "")}`;
  const dark = useDark();
  const [svg, setSvg] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [source, setSource] = useState(false);
  const [large, setLarge] = useState(false);
  useEffect(() => {
    if (waiting) return;
    let gone = false;
    draw(id, code, dark).then(
      (s) => {
        if (gone) return;
        setSvg(s);
        setProblem(null);
      },
      (e) => !gone && setProblem(e instanceof Error ? e.message.split("\n")[0] : String(e)),
    );
    return () => {
      gone = true;
    };
  }, [id, code, dark, waiting]);

  if (waiting || (!svg && !problem))
    return (
      <div className="not-prose my-2 rounded-lg border border-border/50 bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
        <Shimmer duration={1.2}>Drawing a diagram…</Shimmer>
      </div>
    );
  const save = () => {
    const url = URL.createObjectURL(new Blob([svg ?? ""], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "diagram.svg";
    a.click();
    URL.revokeObjectURL(url);
  };
  const shown = source || problem;
  return (
    <div className="not-prose my-2 overflow-hidden rounded-lg border border-border/50 bg-muted/30" data-diagram>
      <div className="flex items-center gap-0.5 border-b border-border/40 bg-muted/20 px-3 py-1">
        <span className="flex-1 truncate font-mono text-[10px] uppercase tracking-wide text-muted-foreground" title={problem ?? undefined}>
          {problem ? "diagram (couldn't be drawn)" : "diagram"}
        </span>
        {!problem && <Tool icon={source ? EyeIcon : CodeIcon} label={source ? "Show the diagram" : "Show its text"} onClick={() => setSource(!source)} />}
        {!problem && <Tool icon={FullscreenIcon} label="Larger" onClick={() => setLarge(true)} />}
        {!problem && <Tool icon={Download01Icon} label="Save as SVG" onClick={save} />}
        <Tool icon={CopyIcon} label="Copy its text" onClick={() => void navigator.clipboard.writeText(code).then(() => toast.success("Copied"))} />
      </div>
      {shown ? (
        <pre className="m-0 overflow-x-auto px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-foreground">{code}</pre>
      ) : (
        <button type="button" onClick={() => setLarge(true)} className="block w-full cursor-zoom-in overflow-x-auto p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: svg ?? "" }} aria-label="Diagram, click to enlarge" />
      )}
      {svg && (
        <Dialog open={large} onOpenChange={setLarge}>
          <DialogContent className="flex h-[88vh] w-[92vw] max-w-none flex-col sm:max-w-none" aria-describedby={undefined}>
            <DialogTitle className="text-[13px]">Diagram</DialogTitle>
            {/* Its ids are taken by the small one, which the arrows refer to: the same drawing, so that is fine. */}
            <div className="min-h-0 flex-1 overflow-auto [&_svg]:mx-auto [&_svg]:h-full [&_svg]:!max-w-none" dangerouslySetInnerHTML={{ __html: svg }} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
