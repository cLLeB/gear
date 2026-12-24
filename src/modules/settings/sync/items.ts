// What settings sync carries, as single items, so that two computers can change
// different settings and both changes are kept.
//
// Only what differs from Gear's defaults is an item. Never carried: keys and
// anything else from the keychain, and what belongs to one computer or can
// start a program there (shells, commands, language servers, run configs, trust,
// tool paths, server addresses).

import type { Agent } from "@/modules/ai/lib/agents";
import type { Snippet } from "@/modules/ai/lib/snippets";
import type { Theme } from "@/modules/theme/types";
import { FEATURE_DEFAULTS } from "../featureSettings";
import { DEFAULT_PREFERENCES, type Preferences } from "../store";

export type Items = Record<string, unknown>;

export const SYNCED_PREFS = [
  "theme",
  "themeId",
  "backgroundTintColor",
  "backgroundTintOpacity",
  "backgroundNoiseOpacity",
  "language",
  "defaultModelId",
  "editorTheme",
  "customInstructions",
  "autocompleteEnabled",
  "autocompleteTrigger",
  "autocompleteProvider",
  "autocompleteModelId",
  "openrouterModelId",
  "reasoningEffort",
  "voiceLanguage",
  "speechRate",
  "agentMaxSteps",
  "favoriteModelIds",
  "vimMode",
  "showHidden",
  "terminalFontFamily",
  "terminalFontWeight",
  "terminalCursorBlink",
  "terminalCursorStyle",
  "terminalLetterSpacing",
  "terminalFontSize",
  "terminalScrollback",
  "agentNotifications",
  "agentNotificationSound",
  "confirmCloseRunningTerminal",
  "wordWrap",
  "wordWrapColumn",
  "sidebarPosition",
  "editorAutoSave",
  "editorAutoSaveDelay",
  "editorFontSize",
  "editorFormatOnSave",
] as const satisfies readonly (keyof Preferences)[];

/** Paths to programs, and a key combination other programs may own. */
const LOCAL_FEATURES = new Set(["debug.pythonPath", "debug.jsDebugPath", "debug.dlvPath", "window.globalHotkey"]);

export interface Everything {
  prefs: Record<string, unknown>;
  themes: Theme[];
  snippets: Snippet[];
  agents: Agent[];
}

/** Compares and keeps values as JSON does, whatever the order of an object's keys. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

export const same = (a: unknown, b: unknown) => stable(a) === stable(b);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function toItems(all: Everything): Items {
  const items: Items = {};
  const defaults = DEFAULT_PREFERENCES as unknown as Record<string, unknown>;
  for (const k of SYNCED_PREFS) if (all.prefs[k] !== undefined && !same(all.prefs[k], defaults[k])) items[`pref:${k}`] = all.prefs[k];
  const features = isObject(all.prefs.featureSettings) ? all.prefs.featureSettings : {};
  for (const [k, d] of Object.entries(FEATURE_DEFAULTS)) if (!LOCAL_FEATURES.has(k) && features[k] !== undefined && !same(features[k], d)) items[`feature:${k}`] = features[k];
  const shortcuts = isObject(all.prefs.shortcuts) ? all.prefs.shortcuts : {};
  for (const [k, v] of Object.entries(shortcuts)) items[`shortcut:${k}`] = v;
  for (const t of all.themes) items[`theme:${t.id}`] = t;
  for (const s of all.snippets) items[`prompt:${s.id}`] = s;
  for (const a of all.agents) items[`agent:${a.id}`] = a;
  return items;
}

/** Whether this version of Gear takes this item, with this value. */
export function accepts(key: string, value: unknown): boolean {
  const [kind, ...rest] = key.split(":");
  const name = rest.join(":");
  const text = (...fields: string[]) => isObject(value) && value.id === name && fields.every((f) => typeof value[f] === "string");
  switch (kind) {
    case "pref": {
      if (!(SYNCED_PREFS as readonly string[]).includes(name)) return false;
      const d = (DEFAULT_PREFERENCES as unknown as Record<string, unknown>)[name];
      return d === null ? value === null || typeof value === "string" : typeof value === typeof d && Array.isArray(value) === Array.isArray(d);
    }
    case "feature":
      return Object.keys(FEATURE_DEFAULTS).includes(name) && !LOCAL_FEATURES.has(name) && typeof value === typeof FEATURE_DEFAULTS[name as keyof typeof FEATURE_DEFAULTS];
    case "shortcut":
      return Array.isArray(value) && value.every(isObject);
    case "theme":
      return text("name") && isObject((value as Record<string, unknown>).variants);
    case "prompt":
      return text("handle", "name", "content");
    case "agent":
      return text("name", "instructions") && !name.startsWith("builtin:");
    default:
      return false;
  }
}

/**
 * Brings both sides together, item by item, from what they last agreed on.
 * An item both changed follows `prefer`. Items this version doesn't know are
 * left as they are on the other side: a newer Gear put them there.
 */
export function merge(base: Items, here: Items, there: Items, prefer: "here" | "there"): Items {
  const out: Items = {};
  for (const k of new Set([...Object.keys(base), ...Object.keys(here), ...Object.keys(there)])) {
    const h = here[k];
    const t = there[k];
    let v: unknown;
    if (t !== undefined && !accepts(k, t)) v = t;
    else if (same(h, t)) v = h;
    else if (same(h, base[k])) v = t;
    else if (same(t, base[k])) v = h;
    else v = prefer === "here" ? h : t;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** What must be written on this computer to get from `here` to `next`. */
export function changes(here: Items, next: Items): { key: string; value: unknown }[] {
  return [...new Set([...Object.keys(here), ...Object.keys(next)])].filter((k) => !same(here[k], next[k]) && (next[k] === undefined || accepts(k, next[k]))).map((key) => ({ key, value: next[key] }));
}

/** `all` with the changes made; an item that is gone goes back to its default. */
export function applyTo(all: Everything, list: { key: string; value: unknown }[]): Everything {
  const next: Everything = { prefs: { ...all.prefs }, themes: [...all.themes], snippets: [...all.snippets], agents: [...all.agents] };
  const put = <T extends { id: string }>(into: T[], id: string, value: unknown): T[] => {
    if (value === undefined) return into.filter((x) => x.id !== id);
    return into.some((x) => x.id === id) ? into.map((x) => (x.id === id ? (value as T) : x)) : [...into, value as T];
  };
  for (const { key, value } of list) {
    const kind = key.slice(0, key.indexOf(":"));
    const name = key.slice(kind.length + 1);
    if (kind === "pref") next.prefs[name] = value === undefined ? (DEFAULT_PREFERENCES as unknown as Record<string, unknown>)[name] : value;
    else if (kind === "feature") {
      const old = isObject(next.prefs.featureSettings) ? next.prefs.featureSettings : { ...FEATURE_DEFAULTS };
      next.prefs.featureSettings = { ...old, [name]: value === undefined ? FEATURE_DEFAULTS[name as keyof typeof FEATURE_DEFAULTS] : value };
    } else if (kind === "shortcut") {
      const old = { ...(isObject(next.prefs.shortcuts) ? next.prefs.shortcuts : {}) };
      if (value === undefined) delete old[name];
      else old[name] = value;
      next.prefs.shortcuts = old;
    } else if (kind === "theme") next.themes = put(next.themes, name, value);
    else if (kind === "prompt") next.snippets = put(next.snippets, name, value);
    else if (kind === "agent") next.agents = put(next.agents, name, value);
  }
  return next;
}
