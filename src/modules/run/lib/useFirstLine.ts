import { useEffect, useState } from "react";
import { canRun, type RunLayers } from "./resolve";
import { readFirstLine } from "./useRunFile";

/**
 * First line of `path`, read only when no run config claims its extension —
 * the case where a `#!` decides whether the Run button works.
 */
export function useFirstLine(path: string | null, layers: RunLayers): string | null {
  const [line, setLine] = useState<{ path: string; text: string | null } | null>(null);
  const needed = !!path && !canRun(path, layers);
  useEffect(() => {
    if (!needed || !path) return;
    let alive = true;
    void readFirstLine(path).then((text) => {
      if (alive) setLine({ path, text });
    });
    return () => {
      alive = false;
    };
  }, [path, needed]);
  return needed && line?.path === path ? line.text : null;
}
