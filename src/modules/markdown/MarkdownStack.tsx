import type { MarkdownTab, Tab } from "@/modules/tabs";
import { MarkdownPreviewPane } from "./MarkdownPreviewPane";
import { placeTab, type SplitView } from "@/modules/tabs/lib/splitView";
import { TabSlot } from "@/modules/tabs/TabSlot";

type Props = {
  tabs: Tab[];
  activeId: number;
  split?: SplitView | null;
  onEditRaw?: (path: string) => void;
};

export function MarkdownStack({ tabs, activeId, split, onEditRaw }: Props) {
  const markdowns = tabs.filter((t): t is MarkdownTab => t.kind === "markdown");
  if (markdowns.length === 0) return null;
  return (
    <div className="relative h-full w-full">
      {markdowns.map((t) => {
        const visible = placeTab(t.id, activeId, split).visible;
        return (
          <TabSlot key={t.id} id={t.id} activeId={activeId} split={split} className="px-3 pt-2 pb-2">
            <MarkdownPreviewPane
              path={t.path}
              visible={visible}
              onEditRaw={onEditRaw ? () => onEditRaw(t.path) : undefined}
            />
          </TabSlot>
        );
      })}
    </div>
  );
}
