// Bring settings, keys and the colour theme over from another editor: shows
// what would change, and changes only what is ticked.

import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { getBindingTokens, SHORTCUTS, type ShortcutId } from "@/modules/shortcuts/shortcuts";
import { applyImport, type Importable, loadImport } from "./load";
import { type EditorInstall, findEditors } from "./paths";

const useEditorImport = create<{ open: boolean }>(() => ({ open: false }));
export const openEditorImport = () => useEditorImport.setState({ open: true });
const close = () => useEditorImport.setState({ open: false });

const nameOf = (id: ShortcutId) => SHORTCUTS.find((s) => s.id === id)?.label ?? id;

export function EditorImportDialog() {
  const open = useEditorImport((s) => s.open);
  return (
    <Dialog open={open} onOpenChange={(o) => useEditorImport.setState({ open: o })}>
      <DialogContent className="flex max-h-[80vh] flex-col gap-3 sm:max-w-lg" data-editor-import>
        <DialogTitle className="text-[15px]">Import from another editor</DialogTitle>
        {open && <Body />}
      </DialogContent>
    </Dialog>
  );
}

function Body() {
  const [editors, setEditors] = useState<EditorInstall[] | null>(null);
  const [picked, setPicked] = useState<EditorInstall | null>(null);
  const [found, setFound] = useState<Importable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void findEditors().then((l) => {
      const used = l.filter((e) => e.files.includes("settings.json") || e.files.includes("keybindings.json"));
      setEditors(used);
      setPicked(used[0] ?? null);
    });
  }, []);
  useEffect(() => {
    if (!picked) return;
    let current = true;
    setFound(null);
    setError(null);
    loadImport(picked).then(
      (f) => {
        if (!current) return;
        setFound(f);
        // Terminals would stop getting these keys: only if the user says so.
        setOff(new Set(f.keys.filter((k) => k.shellKey).map((k) => `key:${k.id}`)));
      },
      (e) => current && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      current = false;
    };
  }, [picked]);

  if (!editors) return <Note>Looking for other editors…</Note>;
  if (!editors.length) return <Note>No settings from VS Code, Cursor, Windsurf or VSCodium on this computer.</Note>;

  const flip = (id: string) =>
    setOff((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const theme = found?.theme?.theme ?? null;
  const settings = found?.settings.filter((c) => !off.has(`set:${c.label}`)) ?? [];
  const keys = found?.keys.filter((k) => !off.has(`key:${k.id}`)) ?? [];
  const withTheme = theme && !off.has("theme");
  const n = settings.length + keys.length + (withTheme ? 1 : 0);
  const nothing = found && !found.settings.length && !found.keys.length && !theme;

  const run = async () => {
    setBusy(true);
    try {
      await applyImport(settings, keys, withTheme ? theme : null);
      toast.success(`Imported ${n} ${n === 1 ? "setting" : "settings"} from ${picked?.name}`);
      close();
    } catch (e) {
      toast.error("The import failed", { description: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <>
      <DialogDescription className="text-[11.5px]">Only what differs from Gear is listed. {picked?.name} isn&apos;t changed, and its snippets already work here.</DialogDescription>
      {editors.length > 1 && (
        <div className="flex flex-wrap gap-1 self-start rounded-lg bg-muted/50 p-0.5">
          {editors.map((e) => (
            <button key={e.user} type="button" aria-pressed={e === picked} onClick={() => setPicked(e)} className={cn("rounded-md px-2.5 py-1 text-[11.5px]", e === picked ? "bg-background font-medium shadow-sm" : "text-muted-foreground")}>
              {e.name}
            </button>
          ))}
        </div>
      )}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {error ? (
          <Note>Couldn&apos;t read its settings: {error}</Note>
        ) : !found ? (
          <Note>Reading its settings…</Note>
        ) : nothing ? (
          <Note>Nothing to import: what {picked?.name} has set, Gear already has{found.theme || found.skippedKeys ? ", or has no counterpart for" : ""}.</Note>
        ) : (
          <>
            {theme && <Row id="theme" label="Colour theme" value={theme.name} off={off} flip={flip} />}
            {found.settings.map((c) => (
              <Row key={c.label} id={`set:${c.label}`} label={c.label} value={c.value} off={off} flip={flip} />
            ))}
            {found.keys.map((k) => (
              <Row
                key={k.id}
                id={`key:${k.id}`}
                label={nameOf(k.id)}
                value={k.bindings.map((b) => getBindingTokens(b).join("+")).join(", ")}
                note={[k.takesFrom.length ? `Taken from ${k.takesFrom.map(nameOf).join(", ")}` : "", k.shellKey ? "Terminals would no longer get this key" : ""].filter(Boolean).join(". ")}
                off={off}
                flip={flip}
              />
            ))}
          </>
        )}
        {found && !nothing && (found.skippedKeys > 0 || (found.theme && !theme)) && (
          <p className="px-2 pt-2 text-[11px] text-muted-foreground">
            {[found.theme && !theme ? `Its theme, ${found.theme.name}, is built into the editor and can't be copied.` : "", found.skippedKeys ? `${found.skippedKeys} ${found.skippedKeys === 1 ? "key has" : "keys have"} no counterpart in Gear.` : ""].filter(Boolean).join(" ")}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" disabled={!n || busy} onClick={() => void run()} data-import-run>
          {n ? `Import ${n}` : "Import"}
        </Button>
      </div>
    </>
  );
}

const Note = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-[12px] text-muted-foreground">{children}</p>;

function Row({ id, label, value, note, off, flip }: { id: string; label: string; value: string; note?: string; off: ReadonlySet<string>; flip: (id: string) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-[12px] hover:bg-muted/50" data-import-row={id}>
      <Checkbox checked={!off.has(id)} onCheckedChange={() => flip(id)} className="mt-0.5" />
      <span className="min-w-0 flex-1">
        {label}
        {note && <span className="block text-[10.5px] text-muted-foreground">{note}</span>}
      </span>
      <span className="max-w-[50%] truncate text-muted-foreground" title={value}>
        {value}
      </span>
    </label>
  );
}
