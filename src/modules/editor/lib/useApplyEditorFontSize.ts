import { resolveFontFamily } from "@/lib/fonts";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { useFeature } from "@/modules/settings/useFeature";
import { useEffect } from "react";

const SIZE_VAR = "--editor-font-size";
const FAMILY_VAR = "--editor-font-family";

/** The user's editor font and its size, for every editor in the window. */
export function useApplyEditorFontSize(): void {
  const fontSize = usePreferencesStore((s) => s.editorFontSize);
  const family = useFeature("editor.fontFamily").trim();

  useEffect(() => {
    document.documentElement.style.setProperty(SIZE_VAR, `${fontSize}px`);
  }, [fontSize]);

  useEffect(() => {
    // Unset, the editor uses the font Gear detected.
    if (family) document.documentElement.style.setProperty(FAMILY_VAR, resolveFontFamily(family));
    else document.documentElement.style.removeProperty(FAMILY_VAR);
  }, [family]);
}
