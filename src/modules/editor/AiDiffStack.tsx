import type { AiDiffTab, Tab } from "@/modules/tabs";
import { AiDiffPane } from "./AiDiffPane";
import { placeTab, type SplitView } from "@/modules/tabs/lib/splitView";
import { TabSlot } from "@/modules/tabs/TabSlot";

type Props = {
  tabs: Tab[];
  activeId: number;
  split?: SplitView | null;
  onAccept: (approvalId: string) => void;
  onReject: (approvalId: string) => void;
};

export function AiDiffStack({ tabs, activeId, split, onAccept, onReject }: Props) {
  const shown = tabs.filter(
    (t): t is AiDiffTab =>
      t.kind === "ai-diff" && placeTab(t.id, activeId, split).visible,
  );
  return shown.map((active) => (
    <TabSlot
      key={active.id}
      id={active.id}
      activeId={activeId}
      split={split}
      className="px-3 pt-2 pb-2"
    >
      <AiDiffPane
        path={active.path}
        originalContent={active.originalContent}
        proposedContent={active.proposedContent}
        status={active.status}
        isNewFile={active.isNewFile}
        onAccept={() => onAccept(active.approvalId)}
        onReject={() => onReject(active.approvalId)}
      />
    </TabSlot>
  ));
}
