// Theme: Switch theme… - every theme in a quick pick, applied live as the
// highlight moves; Enter keeps it, Escape goes back to the one you had.

import { quickPick } from "@/modules/quick-pick";
import { themeControls } from "./ThemeProvider";
import { listBuiltinThemes } from "./themes";

export async function switchTheme(): Promise<void> {
  const c = themeControls();
  if (!c) return;
  const original = c.themeId;
  const items = [
    ...listBuiltinThemes().map((t) => ({ label: t.name, value: t.id, group: "Built in", description: t.id === original ? "current" : undefined })),
    ...c.customThemes.map((t) => ({ label: t.name, value: t.id, group: "Yours", description: t.id === original ? "current" : undefined })),
  ];
  const picked = await quickPick(items, {
    title: "Switch theme",
    placeholder: "Move through the list to preview, Enter to keep",
    onActive: (id) => themeControls()?.previewThemeId(id as string),
  });
  const now = themeControls();
  if (picked && picked !== original) now?.setThemeId(picked);
  now?.previewThemeId(null);
}
