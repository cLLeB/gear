import type {
  GitCommitFileDiffTab,
  GitDiffTab,
  Tab,
} from "@/modules/tabs";
import { GitDiffPane } from "./GitDiffPane";
import { placeTab, type SplitView } from "@/modules/tabs/lib/splitView";
import { TabSlot } from "@/modules/tabs/TabSlot";

type Props = {
  tabs: Tab[];
  activeId: number;
  split?: SplitView | null;
};

export function GitDiffStack({ tabs, activeId, split }: Props) {
  const shown = tabs.filter(
    (t): t is GitDiffTab | GitCommitFileDiffTab =>
      (t.kind === "git-diff" || t.kind === "git-commit-file") &&
      placeTab(t.id, activeId, split).visible,
  );
  return shown.map((t) => (
    <TabSlot
      key={t.id}
      id={t.id}
      activeId={activeId}
      split={split}
      className="px-3 pt-2 pb-2"
    >
      {t.kind === "git-diff" ? (
        <GitDiffPane
          active
          source={{
            kind: "working",
            repoRoot: t.repoRoot,
            path: t.path,
            mode: t.mode,
            originalPath: t.originalPath,
          }}
        />
      ) : (
        <GitDiffPane
          active
          source={{
            kind: "commit",
            repoRoot: t.repoRoot,
            sha: t.sha,
            path: t.path,
            originalPath: t.originalPath,
          }}
          chipLabel={t.shortSha}
        />
      )}
    </TabSlot>
  ));
}
