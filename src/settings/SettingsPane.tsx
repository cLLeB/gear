import { cn } from "@/lib/utils";
import { usePreferencesStore } from "@/modules/settings/preferences";
import type { SettingsTab } from "@/modules/settings/openSettingsWindow";
import {
  AiScanIcon,
  InformationCircleIcon,
  PaintBoardIcon,
  UserMultiple02Icon,
  PlayIcon,
  KeyboardIcon,
  SlidersHorizontalIcon,
  ToggleOnIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type JSX, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AboutSection } from "./sections/AboutSection";
import { AgentsSection } from "./sections/AgentsSection";
import { FeaturesSection } from "./sections/FeaturesSection";
import { GeneralSection } from "./sections/GeneralSection";
import { ModelsSection } from "./sections/ModelsSection";
import { RunSection } from "./sections/RunSection";
import { ShortcutsSection } from "./sections/ShortcutsSection";
import { ThemesSection } from "./sections/ThemesSection";

const TAB_DEFS: {
  id: SettingsTab;
  labelKey: string;
  icon: typeof SlidersHorizontalIcon;
  component: () => JSX.Element;
}[] = [
  { id: "general",   labelKey: "settings.tabs.general",   icon: SlidersHorizontalIcon, component: GeneralSection },
  { id: "themes",    labelKey: "settings.tabs.themes",    icon: PaintBoardIcon,       component: ThemesSection },
  { id: "shortcuts", labelKey: "settings.tabs.shortcuts", icon: KeyboardIcon,         component: ShortcutsSection },
  { id: "features",  labelKey: "settings.tabs.features",  icon: ToggleOnIcon,        component: FeaturesSection },
  { id: "run",       labelKey: "settings.tabs.run",       icon: PlayIcon,             component: RunSection },
  { id: "models",    labelKey: "settings.tabs.models",    icon: AiScanIcon,           component: ModelsSection },
  { id: "agents",    labelKey: "settings.tabs.agents",    icon: UserMultiple02Icon,   component: AgentsSection },
  { id: "about",     labelKey: "settings.tabs.about",     icon: InformationCircleIcon, component: AboutSection },
];

const VALID_TABS: SettingsTab[] = TAB_DEFS.map((t) => t.id);

function toValidTab(s?: string): SettingsTab {
  if (s && (VALID_TABS as string[]).includes(s)) return s as SettingsTab;
  return "general";
}

interface SettingsPaneProps {
  section?: string;
  onSectionChange?: (section: string) => void;
}

export function SettingsPane({ section, onSectionChange }: SettingsPaneProps) {
  const { t } = useTranslation();
  const [active, setActive] = useState<SettingsTab>(() => toValidTab(section));
  const init = usePreferencesStore((s) => s.init);

  useEffect(() => { void init(); }, [init]);

  // Sync when parent navigates to a specific section (e.g. "models" deep-link).
  useEffect(() => {
    if (section) setActive(toValidTab(section));
  }, [section]);

  const TABS = TAB_DEFS.map((tab) => ({ ...tab, label: t(tab.labelKey) }));
  const ActiveSection = TABS.find((tab) => tab.id === active)?.component;

  const handleSelect = (id: SettingsTab) => {
    setActive(id);
    onSectionChange?.(id);
  };

  // Keep the open section's chip in view when the row scrolls.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector<HTMLElement>("[aria-current=page]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  return (
    // Sized by the pane, not the window: a split or a restored window narrows
    // it. The workspace card is the frame; narrow, the sections become a row
    // of labelled chips across the top, wide, a labelled list down the side.
    <div className="@container/settings h-full min-w-0">
      <div className="flex h-full flex-col overflow-hidden text-foreground select-none @2xl/settings:flex-row" data-settings-pane>
        <nav
          ref={navRef}
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/40 px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden @2xl/settings:w-52 @2xl/settings:flex-col @2xl/settings:overflow-y-auto @2xl/settings:border-r @2xl/settings:border-b-0 @2xl/settings:px-3 @2xl/settings:py-5"
          data-settings-nav
        >
          <h2 className="mb-2 hidden px-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground @2xl/settings:block">Settings</h2>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => handleSelect(tab.id)}
              title={tab.label}
              aria-current={active === tab.id ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium transition-colors",
                active === tab.id ? "bg-primary/12 text-primary" : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
              )}
            >
              <HugeiconsIcon icon={tab.icon} size={15} strokeWidth={active === tab.id ? 2.25 : 1.75} className="shrink-0" />
              <span className="whitespace-nowrap">{tab.label}</span>
            </button>
          ))}
        </nav>

        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-5 pb-10 @3xl/settings:px-10 @3xl/settings:pt-8 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div className="mx-auto w-full max-w-3xl">{ActiveSection && <ActiveSection />}</div>
        </main>
      </div>
    </div>
  );
}
