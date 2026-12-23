import { indentUnit } from "@codemirror/language";
import {
  type Extension,
  StateEffect,
  StateField,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
  ViewPlugin,
} from "@codemirror/view";
import { toast } from "sonner";
import {
  LanguageServerClient,
  languageServerPlugin,
  renameSymbol,
} from "codemirror-languageserver";
import { type CallItem, type CallNode, callNodes, openPeek, peek, type Place, placesOf } from "./peek";
import type { LspSymbol } from "./usageCounts";
import type { LspCodeAction, LspCommand } from "./codeActions";
import { COMPLETION_CAPABILITIES, type LspCompletionItem, type LspCompletions } from "./completion";
import type { LspSignatureHelp } from "./signatureHelp";
import { showServerDiagnostics } from "@/modules/diagnostics/serverDiagnostics";
import { setServerProblems } from "@/modules/problems/store";
import { highlightText } from "@/modules/editor/lib/highlightText";
import { type LookupKind, lookupProvider } from "@/modules/editor/lib/lookup";
import { editorViewForPath } from "@/modules/editor/lib/activeEditor";
import { fileUriToPath, uriKey } from "./uri";
import { applyWorkspaceEdit } from "./workspaceEdit";

export {
  languageServerWithTransport,
  SynchronizationMethod,
} from "codemirror-languageserver";

const SEVERITY: Record<number, "error" | "warning" | "info" | "hint"> = { 1: "error", 2: "warning", 3: "info", 4: "hint" };
const sourceOf = (d: { source?: string; code?: unknown }) => [d.source, typeof d.code === "string" || typeof d.code === "number" ? `(${d.code})` : ""].filter(Boolean).join(" ");

type LspPos = { line: number; character: number };
/** A diagnostic as the server sent it (code and data included, which its fixes need back). */
export type LspRawDiagnostic = { range: { start: LspPos; end: LspPos }; message: string; severity?: number; source?: string; code?: unknown; data?: unknown };
export type LspInlayHint = {
  position: LspPos;
  label: string | { value: string }[];
  /** 1 = type, 2 = parameter. */
  kind?: number;
  paddingLeft?: boolean;
  paddingRight?: boolean;
};

function offsetOf(doc: Text, pos: LspPos): number {
  if (pos.line >= doc.lines) return doc.length;
  const line = doc.line(pos.line + 1);
  return Math.min(line.from + pos.character, line.to);
}

// The lib's formatDocument command fires and forgets; save needs to await
// the edits before writing to disk.
export async function formatDocumentAndWait(
  view: EditorView,
): Promise<boolean> {
  const plugin = view.plugin(languageServerPlugin);
  if (!plugin) return false;
  const { client } = plugin;
  if (!client.ready || !client.capabilities?.documentFormattingProvider) {
    return false;
  }
  const doc = view.state.doc;
  const edits = await client.textDocumentFormatting({
    textDocument: { uri: plugin.documentUri },
    options: {
      tabSize: view.state.tabSize,
      insertSpaces: view.state.facet(indentUnit) !== "\t",
    },
  });
  if (!edits || edits.length === 0) return false;
  // Edits are offsets into the requested snapshot; typing during the
  // round-trip would corrupt the document.
  if (view.state.doc !== doc) return false;
  view.dispatch({
    changes: edits.map((e) => ({
      from: offsetOf(doc, e.range.start),
      to: offsetOf(doc, e.range.end),
      insert: e.newText,
    })),
  });
  return true;
}

// ── LSP hover code highlighting + cmd-hover link affordance (e874b39) ──
function highlightBlock(el: HTMLElement, view: EditorView): void {
  if (el.textContent) el.replaceChildren(highlightText(view.state, el.textContent));
}

// Tooltip docs arrive as plain markdown-rendered code; tokenize them with
// the file's own parser so signatures match the editor theme. Tooltips are
// direct children of the editor DOM, so the outer observer never fires on
// typing; the subtree observer lives only while a tooltip is mounted.
const hoverCodeHighlight = ViewPlugin.define((view) => {
  const seen = new WeakSet<HTMLElement>();
  const inner = new Map<Element, MutationObserver>();

  const scan = (root: Element) => {
    const blocks = root.querySelectorAll<HTMLElement>(
      ".documentation pre code",
    );
    for (const el of blocks) {
      if (seen.has(el)) continue;
      seen.add(el);
      highlightBlock(el, view);
    }
  };

  const outer = new MutationObserver((muts) => {
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (
          !(node instanceof Element) ||
          !node.classList.contains("cm-tooltip")
        ) {
          continue;
        }
        scan(node);
        const ob = new MutationObserver(() => scan(node));
        ob.observe(node, { childList: true, subtree: true });
        inner.set(node, ob);
      }
      for (const node of m.removedNodes) {
        if (!(node instanceof Element)) continue;
        inner.get(node)?.disconnect();
        inner.delete(node);
      }
    }
  });
  outer.observe(view.dom, { childList: true });

  return {
    destroy: () => {
      outer.disconnect();
      for (const ob of inner.values()) ob.disconnect();
      inner.clear();
    },
  };
});

const setLinkRange = StateEffect.define<{ from: number; to: number } | null>();
const linkMark = Decoration.mark({ class: "cm-lsp-link" });

const linkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (e.is(setLinkRange)) {
        return e.value
          ? Decoration.set([linkMark.range(e.value.from, e.value.to)])
          : Decoration.none;
      }
    }
    return tr.docChanged ? Decoration.none : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function currentLink(view: EditorView): { from: number; to: number } | null {
  const iter = view.state.field(linkField).iter();
  return iter.value ? { from: iter.from, to: iter.to } : null;
}

function updateLink(view: EditorView, event: MouseEvent | null): void {
  const prev = currentLink(view);
  let next: { from: number; to: number } | null = null;
  if (event && (event.metaKey || event.ctrlKey)) {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos != null) next = view.state.wordAt(pos);
  }
  if (prev?.from === next?.from && prev?.to === next?.to) return;
  view.dispatch({ effects: setLinkRange.of(next) });
}

// Cmd/Ctrl-hover underlines the symbol under the pointer, matching the
// mod-click go-to-definition affordance.
const linkHover: Extension = [
  linkField,
  EditorView.domEventHandlers({
    mousemove: (event, view) => updateLink(view, event),
    keyup: (event, view) => {
      if (event.key === "Meta" || event.key === "Control") {
        updateLink(view, null);
      }
    },
    mouseleave: (_e, view) => updateLink(view, null),
  }),
  EditorView.theme({
    ".cm-lsp-link": {
      textDecoration: "underline",
      textUnderlineOffset: "2.5px",
      color: "var(--primary)",
      cursor: "pointer",
    },
  }),
];

const NAMES: Record<LookupKind, { one: string; many: string; title: string; titles: string }> = {
  definition: { one: "definition", many: "definitions", title: "Definition", titles: "Definitions" },
  typeDefinition: { one: "type definition", many: "type definitions", title: "Type definition", titles: "Type definitions" },
  implementation: { one: "implementation", many: "implementations", title: "Implementation", titles: "Implementations" },
  references: { one: "reference", many: "references", title: "Reference", titles: "References" },
  callers: { one: "caller", many: "callers", title: "Callers", titles: "Callers" },
  calls: { one: "call", many: "calls", title: "Calls made", titles: "Calls made" },
};

const LOOKUP_KEYS: [key: string, kind: LookupKind, peeking: boolean][] = [
  ["F12", "definition", false],
  ["Alt-F12", "definition", true],
  ["Shift-F12", "references", false],
  ["Mod-F12", "implementation", false],
  ["Mod-Shift-F12", "implementation", true],
  ["Shift-Alt-h", "callers", true],
];

export function lspInteractions(opts: {
  client: GearLspClient;
  documentUri: string;
  rootPath: string;
  onExternal: (uri: string, line: number, column: number) => void;
}): Extension {
  const positionAt = (view: EditorView, pos: number): LspPos => {
    const line = view.state.doc.lineAt(pos);
    return { line: line.number - 1, character: pos - line.from };
  };

  const here = uriKey(opts.documentUri);

  const navigate = (view: EditorView, { uri, range }: Place): void => {
    if (uriKey(uri) !== here) return opts.onExternal(uri, range.start.line + 1, range.start.character + 1);
    const target = offsetOf(view.state.doc, range.start);
    view.dispatch({
      selection: { anchor: target },
      effects: EditorView.scrollIntoView(target, { y: "center" }),
    });
    view.focus();
  };

  const holds = ({ uri, range }: Place, at: LspPos): boolean =>
    uriKey(uri) === here &&
    range.start.line === at.line &&
    range.start.character <= at.character &&
    (range.end.line > at.line || range.end.character >= at.character);

  const lookUp = async (view: EditorView, kind: LookupKind, peeking: boolean, pos = view.state.selection.main.head): Promise<void> => {
    const name = NAMES[kind];
    const { doc } = view.state;
    const at = positionAt(view, pos);
    let places: Place[];
    try {
      if (kind === "callers" || kind === "calls") {
        const [item] = (await opts.client.callItems(opts.documentUri, at)) ?? [undefined];
        const roots = item && (await opts.client.callsOf(item, kind));
        if (view.state.doc !== doc || !view.dom.isConnected) return;
        if (!item || !roots) toast.info(opts.client.ready && !(opts.client.capabilities as Record<string, unknown> | undefined)?.callHierarchyProvider ? "This language server doesn't know who calls what" : "Put the cursor on a function's name");
        else if (!roots.length) toast.info(kind === "callers" ? `Nothing calls ${item.name}` : `${item.name} calls nothing in the project`);
        else openPeek(view, { at: pos, title: kind === "callers" ? `Callers of ${item.name}` : `What ${item.name} calls`, places: roots.map((r) => r.place), here: opts.documentUri, root: opts.rootPath, onOpen: (p) => navigate(view, p), calls: { roots, more: (n) => opts.client.callsOf(n.item, kind) } });
        return;
      }
      const answer = await opts.client.lookUp(kind, { textDocument: { uri: opts.documentUri }, position: at });
      if (answer === undefined) {
        toast.info(`This language server doesn't look up ${name.many}`);
        return;
      }
      places = placesOf(answer);
    } catch (e) {
      toast.error(`Couldn't look up ${name.many}`, { description: e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e) });
      return;
    }
    // The place asked about has moved on: typing, or another file.
    if (view.state.doc !== doc || !view.dom.isConnected) return;
    if (!places.length) {
      toast.info(`No ${name.one} found here`);
      return;
    }
    // Already at the definition: what's of interest is who uses it.
    if (kind === "definition" && !peeking && places.length === 1 && holds(places[0], at)) return lookUp(view, "references", false, pos);
    if (places.length === 1 && !peeking) return navigate(view, places[0]);
    openPeek(view, { at: pos, title: places.length === 1 ? name.title : name.titles, places, here: opts.documentUri, root: opts.rootPath, onOpen: (p) => navigate(view, p) });
  };

  return [
    peek,
    lookupProvider.of((view, kind, peeking, pos) => void lookUp(view, kind, peeking, pos)),
    hoverCodeHighlight,
    linkHover,
    keymap.of([
      ...LOOKUP_KEYS.map(([key, kind, peeking]) => ({
        key,
        preventDefault: true,
        run: (view: EditorView) => {
          void lookUp(view, kind, peeking);
          return true;
        },
      })),
      {
        key: "F2",
        preventDefault: true,
        run: renameSymbol,
      },
      {
        key: "Shift-Alt-f",
        preventDefault: true,
        run: (view) => {
          void formatDocumentAndWait(view);
          return true;
        },
      },
    ]),
    EditorView.domEventHandlers({
      mousedown: (event, view) => {
        if (!(event.metaKey || event.ctrlKey) || event.button !== 0) {
          return false;
        }
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        if (pos == null) return false;
        void lookUp(view, "definition", false, pos);
        return true;
      },
    }),
  ];
}

export const peekReferences = (view: EditorView, pos: number): void => view.state.facet(lookupProvider)[0]?.(view, "references", true, pos);

type RawRpc = {
  notify(method: string, params: unknown): Promise<void>;
  request(method: string, params: unknown, timeout: number): Promise<unknown>;
};

// The lib's notify/request maps omit didClose, didSave and the
// shutdown/exit handshake; servers need all three for correct lifecycle.
export class GearLspClient extends LanguageServerClient {
  static hostPid: number | null = null;

  // The lib omits the publishDiagnostics capability and servers like
  // typescript-language-server push no diagnostics without it. processId
  // enables the server-side parent watchdog.
  protected override getInitializeParams() {
    const params = super.getInitializeParams();
    params.processId = GearLspClient.hostPid;
    params.capabilities.textDocument = {
      ...params.capabilities.textDocument,
      publishDiagnostics: { relatedInformation: true },
      inlayHint: { dynamicRegistration: false },
      definition: { linkSupport: true },
      typeDefinition: { linkSupport: true },
      implementation: { linkSupport: true },
      references: {},
      documentSymbol: { hierarchicalDocumentSymbolSupport: true },
      callHierarchy: {},
      completion: COMPLETION_CAPABILITIES,
      codeAction: {
        codeActionLiteralSupport: { codeActionKind: { valueSet: ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"] } },
        isPreferredSupport: true,
        disabledSupport: true,
        dataSupport: true,
        resolveSupport: { properties: ["edit"] },
      },
      signatureHelp: {
        contextSupport: false,
        signatureInformation: { documentationFormat: ["plaintext"], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true },
      },
    } as typeof params.capabilities.textDocument;
    params.capabilities.workspace = {
      ...params.capabilities.workspace,
      applyEdit: true,
      workspaceEdit: { documentChanges: true, resourceOperations: ["create"] },
      fileOperations: { willRename: true, didRename: true },
    };
    return params;
  }

  private known = new Map<string, LspRawDiagnostic[]>();
  /** What the server last said about a file, in its own form. */
  diagnosticsOf(uri: string): readonly LspRawDiagnostic[] {
    return this.known.get(uriKey(uri)) ?? [];
  }

  private readonly heard = new Map<string, number>();
  /**
   * What the server says about a file it was just given (or that just changed):
   * waits for its next word on it, and a moment more, as servers often send
   * a file's syntax errors first and the rest after.
   */
  async freshDiagnostics(uri: string, ms: number): Promise<readonly LspRawDiagnostic[]> {
    const key = uriKey(uri);
    const editors = (this as unknown as { plugins: { documentUri: string }[] }).plugins.some((p) => uriKey(p.documentUri) === key);
    const start = Date.now();
    // Open in an editor and spoken about before: it may well have nothing new to say.
    const until = start + (editors && this.heard.has(key) ? Math.min(ms, 1500) : ms);
    const asked = this.heard.get(key) ?? 0;
    while (Date.now() < until) {
      const at = this.heard.get(key) ?? 0;
      if (at > asked && Date.now() - at > (this.diagnosticsOf(uri).length ? 300 : 800)) break;
      await new Promise((r) => setTimeout(r, 60));
    }
    return this.diagnosticsOf(uri);
  }

  /** Any question about a place in a file. */
  ask(method: string, uri: string, position: LspPos, more: Record<string, unknown> = {}): Promise<unknown> {
    const context = method === "textDocument/references" ? { context: { includeDeclaration: true } } : {};
    return this.raw.request(method, { textDocument: { uri }, position, ...context, ...more }, 15_000);
  }

  async codeActions(params: { textDocument: { uri: string }; range: { start: LspPos; end: LspPos }; context: { diagnostics: readonly LspRawDiagnostic[]; triggerKind: number } }): Promise<LspCodeAction[]> {
    return ((await this.raw.request("textDocument/codeAction", params, 8000)) as LspCodeAction[] | null) ?? [];
  }

  async codeActionResolve(action: LspCodeAction): Promise<LspCodeAction | null> {
    return (await this.raw.request("codeAction/resolve", action, 8000)) as LspCodeAction | null;
  }

  /** What the user picked, to name the edits its command sends back. */
  doing = "Change";

  async executeCommand(c: LspCommand): Promise<void> {
    this.doing = c.title || "Change";
    await this.raw.request("workspace/executeCommand", { command: c.command, arguments: c.arguments }, 20_000);
  }

  /** Whether the server itself runs this command. */
  runs(command: string): boolean {
    const provider = this.capabilities?.executeCommandProvider as { commands?: string[] } | undefined;
    return !!provider?.commands?.includes(command);
  }

  async completion(params: { textDocument: { uri: string }; position: LspPos; context: { triggerKind: number; triggerCharacter?: string } }): Promise<LspCompletions> {
    return (await this.raw.request("textDocument/completion", params, 10_000)) as LspCompletions;
  }

  async completionResolve(item: LspCompletionItem): Promise<LspCompletionItem | null> {
    return (await this.raw.request("completionItem/resolve", item, 8000)) as LspCompletionItem | null;
  }

  /** What has to change in other files (their imports, mostly) before these move; null when the server doesn't do that. */
  async willRenameFiles(files: { oldUri: string; newUri: string }[]): Promise<unknown> {
    const ops = (this.capabilities as { workspace?: { fileOperations?: { willRename?: unknown } } } | undefined)?.workspace?.fileOperations;
    return ops?.willRename ? this.raw.request("workspace/willRenameFiles", { files }, 20_000) : null;
  }

  didRenameFiles(files: { oldUri: string; newUri: string }[]): void {
    const ops = (this.capabilities as { workspace?: { fileOperations?: { didRename?: unknown } } } | undefined)?.workspace?.fileOperations;
    if (ops?.didRename) void this.raw.notify("workspace/didRenameFiles", { files });
  }

  textDocumentOpen(uri: string, languageId: string, text: string): void {
    void this.raw.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 0, text } });
  }

  async signatureHelp(params: { textDocument: { uri: string }; position: LspPos }): Promise<LspSignatureHelp | null> {
    return (await this.raw.request("textDocument/signatureHelp", params, 5000)) as LspSignatureHelp | null;
  }

  // The lib puts a server's messages in the editor directly, where Gear's own
  // checker then replaces them, and only knows a file by the exact text of its
  // address (servers on Windows may answer file:///c%3A/x for file:///C:/x).
  protected override processNotification(notification: Parameters<LanguageServerClient["processNotification"]>[0]): void {
    if (notification.method === "textDocument/publishDiagnostics") {
      const { params } = notification;
      const key = uriKey(params.uri);
      this.heard.set(key, Date.now());
      if (params.diagnostics.length) this.known.set(key, params.diagnostics as LspRawDiagnostic[]);
      else this.known.delete(key);
      const list = params.diagnostics as LspRawDiagnostic[];
      const path = fileUriToPath(params.uri);
      if (path) setServerProblems(path, list.map((d) => ({ path, line: d.range.start.line + 1, column: d.range.start.character + 1, severity: SEVERITY[d.severity ?? 1] ?? "error", message: d.message, source: sourceOf(d) })));
      for (const p of (this as unknown as { plugins: { documentUri: string; view: EditorView }[] }).plugins) {
        if (uriKey(p.documentUri) !== key) continue;
        const { doc } = p.view.state;
        showServerDiagnostics(
          p.view,
          list.map((d) => {
            const from = offsetOf(doc, d.range.start);
            return { from, to: Math.max(from, offsetOf(doc, d.range.end)), severity: SEVERITY[d.severity ?? 1] ?? "error", message: d.message, source: sourceOf(d) };
          }),
        );
      }
      return;
    }
    super.processNotification(notification);
  }

  // The lib only applies the part of a rename that is in the open file, so
  // the edit is applied here, to every file, and the lib gets nothing to do.
  override async textDocumentRename(params: Parameters<LanguageServerClient["textDocumentRename"]>[0]): ReturnType<LanguageServerClient["textDocumentRename"]> {
    const nothing = null as unknown as Awaited<ReturnType<LanguageServerClient["textDocumentRename"]>>;
    const path = fileUriToPath(params.textDocument.uri);
    const docNow = () => (path ? editorViewForPath(path)?.state.doc : undefined);
    const asked = docNow();
    let edit: unknown;
    try {
      edit = await super.textDocumentRename(params);
    } catch (e) {
      toast.error("Couldn't rename that", { description: e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e) });
      return nothing;
    }
    // The positions in the answer are for the text as it was.
    if (docNow() !== asked) toast.info("The file changed while renaming: try again");
    else if (!(await applyWorkspaceEdit(edit, `Renamed to ${params.newName}`))) toast.info("Nothing to rename here");
    return nothing;
  }

  // Not in the bundled lib's typed request map; so asked for directly.
  async textDocumentInlayHint(params: {
    textDocument: { uri: string };
    range: { start: LspPos; end: LspPos };
  }): Promise<LspInlayHint[] | null> {
    const res = await this.raw.request("textDocument/inlayHint", params, 5000);
    return (res as LspInlayHint[] | null) ?? null;
  }

  /** Text versions of the open documents. */
  private readonly versions = new Map<string, number>();

  // A file can be open in two editors, which each report every change. The
  // server gets one document: opened once, and sent whole while there are two.
  override textDocumentDidOpen(params: Parameters<LanguageServerClient["textDocumentDidOpen"]>[0]): ReturnType<LanguageServerClient["textDocumentDidOpen"]> {
    const { uri, text } = params.textDocument;
    if (this.versions.has(uri)) return super.textDocumentDidChange({ textDocument: { uri, version: this.nextVersion(uri) }, contentChanges: [{ text }] });
    this.versions.set(uri, 0);
    return super.textDocumentDidOpen({ ...params, textDocument: { ...params.textDocument, version: 0 } });
  }

  override textDocumentDidChange(params: Parameters<LanguageServerClient["textDocumentDidChange"]>[0]): ReturnType<LanguageServerClient["textDocumentDidChange"]> {
    const { uri } = params.textDocument;
    const editors = (this as unknown as { plugins: { documentUri: string; view: EditorView }[] }).plugins.filter((p) => p.documentUri === uri);
    const contentChanges = editors.length > 1 ? [{ text: editors[editors.length - 1].view.state.doc.toString() }] : params.contentChanges;
    return super.textDocumentDidChange({ textDocument: { uri, version: this.nextVersion(uri) }, contentChanges });
  }

  private nextVersion(uri: string): number {
    const v = (this.versions.get(uri) ?? 0) + 1;
    this.versions.set(uri, v);
    return v;
  }

  textDocumentDidClose(uri: string): void {
    this.versions.delete(uri);
    void this.raw.notify("textDocument/didClose", { textDocument: { uri } });
  }

  textDocumentDidSave(uri: string): void {
    void this.raw.notify("textDocument/didSave", { textDocument: { uri } });
  }

  async documentSymbols(uri: string): Promise<LspSymbol[] | null> {
    return (await this.raw.request("textDocument/documentSymbol", { textDocument: { uri } }, 10_000)) as LspSymbol[] | null;
  }

  async referencesTo(uri: string, position: LspPos): Promise<unknown> {
    return (await this.raw.request("textDocument/references", { textDocument: { uri }, position, context: { includeDeclaration: false } }, 10_000)) ?? null;
  }

  /** What can be asked about at a place; undefined when the server has no call hierarchy. */
  async callItems(uri: string, position: LspPos): Promise<CallItem[] | undefined> {
    if (!this.ready) await this.initializePromise;
    if (!(this.capabilities as Record<string, unknown> | undefined)?.callHierarchyProvider) return undefined;
    return ((await this.raw.request("textDocument/prepareCallHierarchy", { textDocument: { uri }, position }, 10_000)) as CallItem[] | null) ?? [];
  }

  async callsOf(item: CallItem, direction: "callers" | "calls"): Promise<CallNode[]> {
    const answer = await this.raw.request(`callHierarchy/${direction === "callers" ? "incomingCalls" : "outgoingCalls"}`, { item }, 15_000);
    return callNodes(answer, direction);
  }

  /** Undefined when the server can't answer this kind of question. */
  async lookUp(kind: Exclude<LookupKind, "callers" | "calls">, params: { textDocument: { uri: string }; position: LspPos }): Promise<unknown> {
    // Asked while the server is still starting: its answer is worth the wait.
    if (!this.ready) await this.initializePromise;
    if (!(this.capabilities as Record<string, unknown> | undefined)?.[`${kind}Provider`]) return undefined;
    return (await this.raw.request(`textDocument/${kind}`, kind === "references" ? { ...params, context: { includeDeclaration: true } } : params, 10_000)) ?? null;
  }

  async shutdownGracefully(timeoutMs = 2000): Promise<void> {
    try {
      await this.raw.request("shutdown", null, timeoutMs);
      await this.raw.notify("exit", null);
    } catch {
      // Server already dead or unresponsive; the transport kill follows.
    }
  }

  private get raw(): RawRpc {
    return this as unknown as RawRpc;
  }
}
