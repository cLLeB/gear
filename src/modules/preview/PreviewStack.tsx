import type { PreviewTab, Tab } from "@/modules/tabs";
import { useEffect, useRef } from "react";
import { PreviewPane, type PreviewPaneHandle } from "./PreviewPane";
import { placeTab, type SplitView } from "@/modules/tabs/lib/splitView";
import { TabSlot } from "@/modules/tabs/TabSlot";

type Props = {
  tabs: Tab[];
  activeId: number;
  split?: SplitView | null;
  onUrlChange: (id: number, url: string) => void;
  /** The page's own title, for the tab label. */
  onTitleChange?: (id: number, title: string) => void;
  registerHandle: (id: number, handle: PreviewPaneHandle | null) => void;
};

export function PreviewStack({
  tabs,
  activeId, split,
  onUrlChange,
  onTitleChange,
  registerHandle,
}: Props) {
  const previews = tabs.filter((t): t is PreviewTab => t.kind === "preview");

  const registerRef = useRef(registerHandle);
  const urlChangeRef = useRef(onUrlChange);
  const titleChangeRef = useRef(onTitleChange);
  titleChangeRef.current = onTitleChange;
  useEffect(() => {
    registerRef.current = registerHandle;
  }, [registerHandle]);
  useEffect(() => {
    urlChangeRef.current = onUrlChange;
  }, [onUrlChange]);

  const refCallbacks = useRef(
    new Map<number, (h: PreviewPaneHandle | null) => void>(),
  );
  const urlCallbacks = useRef(new Map<number, (url: string) => void>());

  const getRefCallback = (id: number) => {
    let cb = refCallbacks.current.get(id);
    if (!cb) {
      cb = (h: PreviewPaneHandle | null) => registerRef.current(id, h);
      refCallbacks.current.set(id, cb);
    }
    return cb;
  };
  const getUrlCallback = (id: number) => {
    let cb = urlCallbacks.current.get(id);
    if (!cb) {
      cb = (url: string) => urlChangeRef.current(id, url);
      urlCallbacks.current.set(id, cb);
    }
    return cb;
  };

  useEffect(() => {
    const live = new Set(previews.map((t) => t.id));
    for (const id of refCallbacks.current.keys()) {
      if (!live.has(id)) refCallbacks.current.delete(id);
    }
    for (const id of urlCallbacks.current.keys()) {
      if (!live.has(id)) urlCallbacks.current.delete(id);
    }
  }, [previews]);

  if (previews.length === 0) return null;
  return (
    <div className="relative h-full w-full">
      {previews.map((t) => {
        const visible = placeTab(t.id, activeId, split).visible;
        return (
          <TabSlot key={t.id} id={t.id} activeId={activeId} split={split} className="px-3 pt-2 pb-2">
            <PreviewPane
              ref={getRefCallback(t.id)}
              tabId={t.id}
              url={t.url}
              visible={visible}
              onUrlChange={getUrlCallback(t.id)}
              onTitleChange={(title) => titleChangeRef.current?.(t.id, title)}
            />
          </TabSlot>
        );
      })}
    </div>
  );
}
