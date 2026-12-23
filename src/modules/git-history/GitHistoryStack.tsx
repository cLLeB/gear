import type { GitHistoryTab, Tab } from "@/modules/tabs";
import { GitHistoryPane, type GitHistorySearchHandle } from "./GitHistoryPane";
import { placeTab, type SplitView } from "@/modules/tabs/lib/splitView";
import { TabSlot } from "@/modules/tabs/TabSlot";

type CommitFileDiffOpenInput = {
  repoRoot: string;
  sha: string;
  shortSha: string;
  subject: string;
  path: string;
  originalPath: string | null;
};

type Props = {
  tabs: Tab[];
  activeId: number;
  split?: SplitView | null;
  onOpenCommitFile: (input: CommitFileDiffOpenInput) => void;
  onSearchHandle?: (handle: GitHistorySearchHandle | null) => void;
};

export function GitHistoryStack({
  tabs,
  activeId,
  split,
  onOpenCommitFile,
  onSearchHandle,
}: Props) {
  const shown = tabs.filter(
    (t): t is GitHistoryTab =>
      t.kind === "git-history" && placeTab(t.id, activeId, split).visible,
  );
  return shown.map((t) => (
    <TabSlot key={t.id} id={t.id} activeId={activeId} split={split}>
      <GitHistoryPane
        repoRoot={t.repoRoot}
        onOpenCommitFile={onOpenCommitFile}
        onSearchHandle={onSearchHandle}
      />
    </TabSlot>
  ));
}
