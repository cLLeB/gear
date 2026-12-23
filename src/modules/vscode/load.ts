// Reads another editor's settings, keys and colour theme, and applies the
// ones the user picks.

import { parseJson5 } from "@/lib/lang/json5";
import { native } from "@/modules/ai/lib/native";
import { FEATURE_DEFAULTS } from "@/modules/settings/featureSettings";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { importSettings, setFeatureSetting, setShortcuts, setThemeId } from "@/modules/settings/store";
import { SHORTCUTS } from "@/modules/shortcuts/shortcuts";
import { saveCustomTheme } from "@/modules/theme/customThemes";
import { importForeignThemes } from "@/modules/theme/importForeign";
import type { Theme } from "@/modules/theme/types";
import type { EditorInstall } from "./paths";
import { type KeyChange, readKeybindings, readSettings, type SettingChange, type Target, themeText, withKeys } from "./settings";

type Json = Record<string, unknown>;

async function readJson(path: string): Promise<unknown> {
  const r = await native.readFile(path).catch(() => null);
  if (r?.kind !== "text" || !r.content.trim()) return null;
  // A file with a mistake in it shouldn't look like an empty one.
  return parseJson5(r.content.replace(/^\uFEFF/, ""));
}

const asObject = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

/** A path in an extension, resolved within its folder. */
function within(folder: string, from: string, rel: string): string | null {
  const parts = from.split("/").slice(0, -1);
  for (const p of rel.replace(/\\/g, "/").split("/")) {
    if (p === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (p && p !== ".") parts.push(p);
  }
  return `${folder}/${parts.join("/")}`;
}

/** The theme in use, from the extension that brought it; null when it's one built into the editor. */
async function findTheme(name: string, extensions: string, folders: readonly string[]): Promise<Theme | null> {
  for (const f of folders) {
    const folder = `${extensions}/${f}`;
    const themes = asObject(asObject(await readJson(`${folder}/package.json`).catch(() => null)).contributes).themes;
    const hit = Array.isArray(themes) ? (themes as Json[]).find((t) => t.id === name || t.label === name) : undefined;
    if (typeof hit?.path !== "string") continue;
    const files: Json[] = [];
    let at = within(folder, "", hit.path);
    while (at && files.length < 5) {
      const file = asObject(await readJson(at));
      files.push(file);
      at = typeof file.include === "string" ? within(folder, at.slice(folder.length + 1), file.include) : null;
    }
    const text = themeText(name, files, typeof hit.uiTheme === "string" ? hit.uiTheme : undefined);
    return text ? (importForeignThemes("theme.json", text)[0] ?? null) : null;
  }
  return null;
}

export interface Importable {
  settings: SettingChange[];
  keys: KeyChange[];
  /** Keys for commands Gear doesn't have, or that it can't match. */
  skippedKeys: number;
  theme: { name: string; theme: Theme | null } | null;
}

const isSet = (t: Target): boolean => {
  const p = usePreferencesStore.getState();
  return "pref" in t ? p[t.pref] === t.value : (p.featureSettings?.[t.feature] ?? FEATURE_DEFAULTS[t.feature]) === t.value;
};

export async function loadImport(e: EditorInstall): Promise<Importable> {
  const settings = asObject(await readJson(`${e.user}/settings.json`));
  const folders = await native.readDir(e.extensions).then((l) => l.filter((x) => x.kind !== "file").map((x) => x.name), () => [] as string[]);
  const ids = folders.map((f) => f.replace(/-\d+\.\d+\.\d+.*$/, ""));
  const { changes, skipped } = readKeybindings(await readJson(`${e.user}/keybindings.json`), SHORTCUTS, usePreferencesStore.getState().shortcuts ?? {});
  const name = typeof settings["workbench.colorTheme"] === "string" ? settings["workbench.colorTheme"] : null;
  const theme = name ? await findTheme(name, e.extensions, folders).catch(() => null) : null;
  return {
    settings: readSettings(settings, ids).filter((c) => !c.targets.every(isSet)),
    keys: changes,
    skippedKeys: skipped,
    theme: name ? { name, theme } : null,
  };
}

export async function applyImport(settings: readonly SettingChange[], keys: readonly KeyChange[], theme: Theme | null): Promise<void> {
  const targets = settings.flatMap((c) => c.targets);
  await importSettings(Object.fromEntries(targets.flatMap((t) => ("pref" in t ? [[t.pref, t.value]] : []))));
  // One at a time: each write reads all of them back first.
  for (const t of targets) if ("feature" in t) await setFeatureSetting(t.feature, t.value as never);
  if (keys.length) await setShortcuts(withKeys(keys, SHORTCUTS, usePreferencesStore.getState().shortcuts ?? {}));
  if (theme) {
    await saveCustomTheme(theme);
    await setThemeId(theme.id);
  }
}
