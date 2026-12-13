import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ArrowDown01Icon,
  Folder01Icon,
  Home03Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { currentWorkspaceEnv } from "@/modules/workspace";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { segmentsFromCwd } from "./lib/pathUtils";

type Props = {
  cwd: string | null;
  filePath?: string | null;
  home: string | null;
  onCd: (path: string) => void;
};

function dirname(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i <= 0) return "/";
  return path.slice(0, i);
}

function basename(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i === -1 ? path : path.slice(i + 1);
}

/** Folders shown by name before the file or folder; the ones above sit behind "…". */
const SHOWN_PARENTS = 2;

export function splitParents<T>(parents: T[], shown = SHOWN_PARENTS): { hidden: T[]; visible: T[] } {
  const cut = Math.max(0, parents.length - shown);
  return { hidden: parents.slice(0, cut), visible: parents.slice(cut) };
}

export function CwdBreadcrumb({ cwd, filePath, home, onCd }: Props) {
  const list = (parents: ReturnType<typeof segmentsFromCwd>, last: React.ReactNode) => {
    const { hidden, visible } = splitParents(parents);
    return (
      <Breadcrumb className="min-w-0">
        <BreadcrumbList className="flex-nowrap gap-0.5 overflow-hidden text-[11px] sm:gap-0.5">
          {hidden.length > 0 ? <CollapsedSegments segments={hidden} onCd={onCd} /> : null}
          {visible.map((s) => (
            <BreadcrumbSegment key={s.fullPath} label={s.label} isHome={s.isHome} onClick={() => onCd(s.fullPath)} />
          ))}
          <BreadcrumbItem className="min-w-0">{last}</BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    );
  };

  // File mode: dir segments navigate; filename is the terminal leaf.
  if (filePath) {
    const name = basename(filePath);
    return list(
      segmentsFromCwd(dirname(filePath), home),
      <BreadcrumbPage className="max-w-[12rem] truncate font-medium text-foreground" title={filePath}>
        {name}
      </BreadcrumbPage>,
    );
  }

  // Tabs without a folder (settings, pages, tool panes) show nothing rather than "no directory".
  if (!cwd) return null;

  const segments = segmentsFromCwd(cwd, home);
  const current = segments[segments.length - 1];
  return list(segments.slice(0, -1), <CurrentSegmentDropdown label={current.label} path={current.fullPath} onCd={onCd} />);
}

function BreadcrumbSegment({
  label,
  isHome,
  onClick,
}: {
  label: string;
  isHome: boolean;
  onClick: () => void;
}) {
  return (
    <>
      <BreadcrumbItem className="shrink-0">
        <BreadcrumbLink asChild>
          <button
            type="button"
            onClick={onClick}
            title={label}
            className="flex min-w-0 max-w-[9rem] cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <span className="flex min-w-0 items-center gap-1 truncate">
              {isHome ? (
                <HugeiconsIcon
                  icon={Home03Icon}
                  className="size-3"
                  strokeWidth={1.75}
                />
              ) : null}
              <span className="truncate">{isHome ? "Home" : label}</span>
            </span>
          </button>
        </BreadcrumbLink>
      </BreadcrumbItem>
      <BreadcrumbSeparator className="[&>svg]:size-3" />
    </>
  );
}

function CurrentSegmentDropdown({
  label,
  path,
  onCd,
}: {
  label: string;
  path: string;
  onCd: (p: string) => void;
}) {
  const showHidden = usePreferencesStore((s) => s.showHidden);
  const [open, setOpen] = useState(false);
  const [children, setChildren] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const dirs = await invoke<string[]>("list_subdirs", {
        path,
        showHidden,
        workspace: currentWorkspaceEnv(),
      });
      setChildren(dirs);
    } catch (e) {
      setError(String(e));
      setChildren([]);
    }
  }, [path, showHidden]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <BreadcrumbPage className="flex min-w-0 max-w-[12rem] cursor-pointer items-center gap-1 truncate rounded-md px-1 py-0.5 font-medium text-foreground hover:bg-muted">
          {label === "~" ? (
            <>
              <HugeiconsIcon
                icon={Home03Icon}
                className="size-3"
                strokeWidth={1.75}
              />
              Home
            </>
          ) : (
            label
          )}
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            className="size-3 opacity-70"
            strokeWidth={2}
          />
        </BreadcrumbPage>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
        {children === null ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            Loading…
          </div>
        ) : children.length === 0 ? (
          <div className="px-2 py-1.5 text-xs text-muted-foreground">
            {error ?? "No subfolders"}
          </div>
        ) : (
          children.map((name) => (
            <DropdownMenuItem
              key={name}
              onSelect={() =>
                onCd(path.endsWith("/") ? `${path}${name}` : `${path}/${name}`)
              }
            >
              <HugeiconsIcon
                icon={Folder01Icon}
                className="size-3.5 text-muted-foreground"
                strokeWidth={1.75}
              />
              {name}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CollapsedSegments({
  segments,
  onCd,
}: {
  segments: { fullPath: string; label: string; isHome: boolean }[];
  onCd: (p: string) => void;
}) {
  return (
    <span className="contents">
      <BreadcrumbItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              title="Show hidden folders"
              className="flex items-center rounded-md px-1 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <HugeiconsIcon
                icon={MoreHorizontalIcon}
                className="size-3"
                strokeWidth={1.75}
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-44">
            {segments.map((s) => (
              <DropdownMenuItem
                key={s.fullPath}
                onSelect={() => onCd(s.fullPath)}
              >
                <HugeiconsIcon
                  icon={s.isHome ? Home03Icon : Folder01Icon}
                  className="size-3.5 text-muted-foreground"
                  strokeWidth={1.75}
                />
                <span className="truncate">{s.isHome ? "Home" : s.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </BreadcrumbItem>
      <BreadcrumbSeparator className="[&>svg]:size-3" />
    </span>
  );
}
