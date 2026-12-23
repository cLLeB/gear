import { app } from "@/app/appBridge";
import { cn } from "@/lib/utils";
import type { HTMLAttributes, ReactNode } from "react";
import { placeTab, type SplitView } from "./lib/splitView";

type Props = Omit<HTMLAttributes<HTMLDivElement>, "id" | "children"> & {
  id: number;
  activeId: number;
  split?: SplitView | null;
  children: ReactNode | ((visible: boolean) => ReactNode);
};

/**
 * One tab's place in the workspace: all of it, one side of a split, or hidden.
 * Pressing anywhere in a visible side makes its tab the active one.
 */
export function TabSlot({ id, activeId, split, className, style, children, ...rest }: Props) {
  const { visible, style: place } = placeTab(id, activeId, split);
  return (
    <div
      {...rest}
      data-tab-slot={id}
      // Commands skip editors under "invisible": a hidden tab must not be edited.
      className={cn("absolute inset-0", !visible && "invisible", className)}
      style={{ ...style, ...place, visibility: visible ? "visible" : "hidden", pointerEvents: visible ? "auto" : "none" }}
      aria-hidden={!visible}
      onPointerDownCapture={visible && id !== activeId ? () => app().activateTab(id) : undefined}
    >
      {typeof children === "function" ? children(visible) : children}
    </div>
  );
}
