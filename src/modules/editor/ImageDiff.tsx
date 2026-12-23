import { type CSSProperties, type PointerEvent, type ReactNode, useEffect, useState } from "react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { type GitBlobDiff, native } from "@/modules/ai/lib/native";
import { formatBytes } from "@/modules/tools/paneHandle";
import { fitScale, type Side, type Size, sideOf, sizeChange } from "./lib/imageDiff";

type Source = { repoRoot: string; path: string; originalPath: string | null } & ({ kind: "working"; mode: "-" | "+" } | { kind: "commit"; sha: string });

const MODES = [
  { id: "side", label: "Side by side", title: "Both versions next to each other" },
  { id: "swipe", label: "Swipe", title: "Drag across to go from the old version to the new one" },
  { id: "fade", label: "Fade", title: "Fade from the old version to the new one" },
  { id: "difference", label: "Difference", title: "Only what changed is bright; black is identical" },
] as const;
type Mode = (typeof MODES)[number]["id"];

// Shows through where the picture is transparent.
const CHECKS: CSSProperties = {
  backgroundImage: "conic-gradient(#8883 25%, transparent 0 50%, #8883 0 75%, transparent 0)",
  backgroundSize: "16px 16px",
};
const GAP = 24;
const LABELS = 28;

function useRoom() {
  // Kept in state: the box only appears once the pictures are loaded.
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [room, setRoom] = useState<Size>({ w: 0, h: 0 });
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, room] as const;
}

/** The size a picture was made at, once it has been read. */
function useNaturalSize(side: Side | null): Size | "broken" | null {
  const url = side?.kind === "image" ? side.url : null;
  const [got, setGot] = useState<{ url: string; size: Size | "broken" } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const img = new Image();
    // An SVG without a size of its own reports none.
    img.onload = () => live && setGot({ url, size: { w: img.naturalWidth || 256, h: img.naturalHeight || 256 } });
    img.onerror = () => live && setGot({ url, size: "broken" });
    img.src = url;
    return () => {
      live = false;
    };
  }, [url]);
  return got && got.url === url ? got.size : null;
}

export function ImageDiff({ source, version }: { source: Source; version: number }) {
  const { repoRoot, path, originalPath } = source;
  const staged = source.kind === "working" && source.mode === "+";
  const sha = source.kind === "commit" ? source.sha : undefined;
  const [diff, setDiff] = useState<GitBlobDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("side");
  const [at, setAt] = useState(50);
  const [box, room] = useRoom();

  useEffect(() => {
    let live = true;
    setError(null);
    native
      .gitBlobDiff(repoRoot, path, { staged, sha, originalPath })
      .then((d) => live && setDiff(d))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [repoRoot, path, staged, sha, originalPath, version]);

  const before = diff && sideOf(diff.before, originalPath || path);
  const after = diff && sideOf(diff.after, path);
  const sizeA = useNaturalSize(before);
  const sizeB = useNaturalSize(after);

  if (error) return <p className="flex h-full items-center justify-center px-6 text-[11.5px] text-destructive">{error}</p>;
  if (!before || !after)
    return (
      <div className="flex h-full items-center justify-center gap-2 text-[11px] text-muted-foreground">
        <Spinner className="size-3" />
        Loading images…
      </div>
    );

  const sizes = [sizeA, sizeB].filter((s): s is Size => !!s && s !== "broken");
  const both = sizes.length === 2;
  const shown = both ? mode : "side";
  const columns = before.kind === "none" || after.kind === "none" ? 1 : 2;
  const scale = fitScale(sizes, shown === "side" ? { w: (room.w - GAP * (columns - 1)) / columns, h: room.h - LABELS } : room);
  const identical = both && before.kind === "image" && after.kind === "image" && before.url === after.url;

  const picture = (side: Side, size: Size | "broken" | null, alt: string, style?: CSSProperties): ReactNode =>
    side.kind === "image" && size && size !== "broken" ? (
      <img src={side.url} alt={alt} draggable={false} style={{ width: size.w * scale, height: size.h * scale, imageRendering: scale >= 2 ? "pixelated" : undefined, ...style }} className="max-w-none" />
    ) : null;

  const column = (side: Side, size: Size | "broken" | null, label: string, tone: string) => (
    <figure className="flex min-w-0 flex-col items-center gap-2" data-image-side={label}>
      <figcaption className="flex h-5 items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
        <span className={cn("font-medium", tone)}>{label}</span>
        {side.kind === "image" && size && size !== "broken" && (
          <span>
            {size.w} × {size.h} · {formatBytes(side.bytes)}
          </span>
        )}
      </figcaption>
      {side.kind === "note" || size === "broken" ? (
        <p className="rounded-md border border-dashed border-border px-4 py-6 text-[11.5px] text-muted-foreground">{side.kind === "note" ? side.text : "This version isn't a picture that can be shown"}</p>
      ) : (
        <div style={CHECKS} className="outline outline-border/60">
          {picture(side, size, `${label}: ${path}`)}
        </div>
      )}
    </figure>
  );

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (shown !== "swipe" || (e.type === "pointermove" && !e.currentTarget.hasPointerCapture(e.pointerId))) return;
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    setAt(Math.min(100, Math.max(0, ((e.clientX - r.left) / r.width) * 100)));
  };

  const summary = before.kind === "none" ? "New image" : after.kind === "none" ? "Deleted image" : identical ? "The picture is the same" : before.kind === "image" && after.kind === "image" ? `File size ${sizeChange(before.bytes, after.bytes)}` : "";

  return (
    <div className="flex h-full flex-col" data-image-diff={shown}>
      <div className="flex shrink-0 items-center gap-1 border-b border-border/40 px-3 py-1.5 text-[11px]">
        {both &&
          MODES.map((m) => (
            <button key={m.id} type="button" title={m.title} aria-pressed={mode === m.id} onClick={() => setMode(m.id)} className={cn("rounded px-2 py-0.5", mode === m.id ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/40 hover:text-foreground")}>
              {m.label}
            </button>
          ))}
        {(shown === "swipe" || shown === "fade") && (
          <input type="range" min={0} max={100} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-label={shown === "swipe" ? "Where the new version starts" : "How much of the new version shows"} className="ml-2 w-40 accent-primary" />
        )}
        <span className="ml-auto text-muted-foreground">
          {summary}
          {sizes.length > 0 && scale !== 1 ? ` · shown at ${Math.round(scale * 100)}%` : ""}
        </span>
      </div>
      <div className="min-h-0 flex-1 p-4">
        <div ref={box} className="flex h-full items-center justify-center overflow-hidden" style={{ gap: GAP }}>
          {shown === "side" ? (
            <>
              {before.kind !== "none" && column(before, sizeA, "Before", "text-rose-600 dark:text-rose-400")}
              {after.kind !== "none" && column(after, sizeB, "After", "text-emerald-600 dark:text-emerald-400")}
              {before.kind === "none" && after.kind === "none" && <p className="text-[11.5px] text-muted-foreground">Neither version of this file exists.</p>}
            </>
          ) : (
            <div
              className={cn("relative touch-none outline outline-border/60", shown === "swipe" && "cursor-ew-resize", shown === "difference" && "isolate bg-black")}
              style={{ ...(shown === "difference" ? {} : CHECKS), width: Math.max(...sizes.map((s) => s.w)) * scale, height: Math.max(...sizes.map((s) => s.h)) * scale }}
              onPointerDown={drag}
              onPointerMove={drag}
            >
              <div className="absolute inset-0" style={shown === "swipe" ? { clipPath: `inset(0 ${100 - at}% 0 0)` } : shown === "fade" ? { opacity: 1 - at / 100 } : undefined}>
                {picture(before, sizeA, "Before")}
              </div>
              <div className="absolute inset-0" style={shown === "swipe" ? { clipPath: `inset(0 0 0 ${at}%)` } : shown === "fade" ? { opacity: at / 100 } : { mixBlendMode: "difference" }}>
                {picture(after, sizeB, "After")}
              </div>
              {shown === "swipe" && <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary" style={{ left: `${at}%` }} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
