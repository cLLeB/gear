import { useTheme } from "@/modules/theme";
import { Toaster as Sonner, type ToasterProps } from "sonner";

const Toaster = ({ ...props }: ToasterProps) => {
  const { resolvedMode } = useTheme();

  return (
    <Sonner
      theme={resolvedMode}
      className="toaster group"
      // Every notification can be dismissed by hand, not only by waiting.
      closeButton
      // Each kind says what it is at a glance; the close button sits top-right where people reach for it.
      toastOptions={{
        classNames: {
          toast: "rounded-xl! shadow-xl! gap-2.5!",
          title: "text-[12.5px]! font-medium!",
          description: "text-[11.5px]! text-muted-foreground!",
          icon: "opacity-90",
          success: "[&_[data-icon]]:text-emerald-500",
          error: "[&_[data-icon]]:text-rose-500",
          warning: "[&_[data-icon]]:text-amber-500",
          info: "[&_[data-icon]]:text-sky-500",
          closeButton: "left-auto! right-0! translate-x-[35%]! -translate-y-[35%]! bg-popover! border-border!",
        },
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      {...props}
    />
  );
};

export { Toaster };
