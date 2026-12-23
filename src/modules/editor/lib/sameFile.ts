// One file open in two editors (beside itself, or among pieces of several
// files) is one text: what is typed in one shows in the other at once.

import { Annotation, Transaction } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { twinsOf } from "./activeEditor";
import { fromDisk } from "./externalFormat";

const fromTwin = Annotation.define<boolean>();

export function passToTwins(u: ViewUpdate, twins: readonly EditorView[]): void {
  // Every editor reads a file that changed on disk for itself.
  if (!u.docChanged || u.transactions.some((tr) => tr.annotation(fromTwin) || tr.annotation(fromDisk))) return;
  for (const other of twins) {
    // Text that is still loading, or already differs, can't take the same change.
    if (!other.state.doc.eq(u.startState.doc)) continue;
    // Each editor undoes its own typing only.
    other.dispatch({ changes: u.changes, annotations: [fromTwin.of(true), Transaction.addToHistory.of(false)], filter: false });
  }
}

export const sameFile = EditorView.updateListener.of((u) => passToTwins(u, u.docChanged ? twinsOf(u.view) : []));
