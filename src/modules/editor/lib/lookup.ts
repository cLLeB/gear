// Questions about the name at the cursor that a language server answers, for
// the command palette: the editor itself doesn't know which server it has.

import { Facet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { toast } from "sonner";

export type LookupKind = "definition" | "typeDefinition" | "implementation" | "references" | "callers" | "calls";
export type Lookup = (view: EditorView, kind: LookupKind, peek: boolean, pos?: number) => void;

export const lookupProvider = Facet.define<Lookup>();

export function lookUp(view: EditorView, kind: LookupKind, peek: boolean): void {
  const [ask] = view.state.facet(lookupProvider);
  if (ask) ask(view, kind, peek);
  else toast.info("No language server is running for this file");
}
