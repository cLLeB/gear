// Choosing who makes the vectors, and adding documentation.

import { toast } from "sonner";
import { inputBox, quickPick } from "@/modules/quick-pick";
import { PROVIDERS } from "../config";
import { useChatStore } from "../store/chatStore";
import { indexOf } from "./codeIndex";
import { addDocs, type DocSet, removeDocs, useDocs } from "./docs";
import { chooseEmbedder, type Embedder, listEmbedders, staysHere, useEmbedder } from "./embed";

const nameOf = (p: Embedder["provider"]) => PROVIDERS.find((x) => x.id === p)?.label ?? p;

/** Search by meaning: off, or done by one of the models the user has. */
export async function chooseSearch(): Promise<void> {
  const t = toast.loading("Looking for models that can do this…");
  const found = await listEmbedders();
  toast.dismiss(t);
  const now = useEmbedder.getState().chosen;
  const pick = await quickPick<Embedder | "words">(
    [
      { label: `${now ? "" : "✓ "}By words only`, description: "nothing leaves this computer", value: "words" },
      ...found.map((e) => ({
        label: `${now?.provider === e.provider && now.model === e.model ? "✓ " : ""}${e.model}`,
        description: `${nameOf(e.provider)} · ${staysHere(e) ? "stays on this computer" : "the project's code is sent there"}`,
        value: e,
      })),
    ],
    { title: "How should the AI search your project?", placeholder: found.length ? "A model that makes embeddings also finds code that says it in other words" : "No embedding models found. OpenAI, Gemini, Mistral and OpenRouter keys have some; so do Ollama and LM Studio once one is downloaded" },
  );
  if (!pick) return;
  chooseEmbedder(pick === "words" ? null : pick);
  if (pick === "words") return void toast.success("The AI searches by words");
  const root = useChatStore.getState().live.getWorkspaceRoot();
  if (!root) return void toast.success(`Searching with ${pick.model}`, { description: "The project is read the first time the AI searches it." });
  const working = toast.loading(`Reading the project with ${pick.model}…`);
  const r = await indexOf(root).search("main entry point", 1);
  if (r.problem) {
    chooseEmbedder(now);
    toast.error(`Couldn't use ${pick.model}`, { id: working, description: r.problem });
  } else toast.success(`The AI can search this project by meaning`, { id: working });
}

function nameFor(url: string): string {
  const u = new URL(url);
  const host = u.hostname.replace(/^(www|docs?|developer|api|en)\./, "").replace(/\.(com|org|io|dev|net|rs|sh|ai|app)$/, "");
  return host.split(".")[0] || u.hostname;
}

export async function newDocs(again?: DocSet): Promise<void> {
  let url = again?.url;
  if (!url) {
    const typed = await inputBox({ title: "Add documentation", placeholder: "https://react.dev/reference", validate: (v) => (/^(https?:\/\/)?[^\s/]+\.[^\s]+$/i.test(v.trim()) || /^https?:\/\/localhost/i.test(v.trim()) ? null : "The address of its first page") });
    if (!typed?.trim()) return;
    url = /^https?:/i.test(typed.trim()) ? typed.trim() : `https://${typed.trim()}`;
  }
  const name = again?.name ?? (await inputBox({ title: "What should it be called?", value: nameFor(url), placeholder: "You type @ and this name" }))?.trim();
  if (!name) return;
  const stop = new AbortController();
  const show = (n: number) => toast.loading(`Reading ${name}: ${n} page${n === 1 ? "" : "s"}`, { id: `docs-${name}`, action: { label: "Stop", onClick: () => stop.abort() } });
  show(0);
  try {
    const set = await addDocs(name, url, show, stop.signal);
    toast.success(`${name} is ready: ${set.pages} pages`, { id: `docs-${name}`, description: `Type @${name.toLowerCase().replace(/\s+/g, "")} to have the AI use it.`, action: undefined });
  } catch (e) {
    if (stop.signal.aborted) toast.dismiss(`docs-${name}`);
    else toast.error(`Couldn't read ${name}`, { id: `docs-${name}`, description: e instanceof Error ? e.message : String(e), action: undefined });
  }
}

export async function showDocs(): Promise<void> {
  const { sets } = useDocs.getState();
  const pick = await quickPick<DocSet | "new">([{ label: "＋ Add documentation…", description: "from its address", value: "new" }, ...sets.map((d) => ({ label: d.name, description: `${d.pages} pages · read ${new Date(d.at).toLocaleDateString()}`, detail: d.url, value: d }))], { title: "Documentation the AI can use", placeholder: "Named with @ in a message" });
  if (!pick) return;
  if (pick === "new") return newDocs();
  const next = await quickPick([{ label: "Read it again", description: "for what changed since", value: "again" }, { label: "Remove", value: "remove" }], { title: pick.name });
  if (next === "again") await newDocs(pick);
  if (next === "remove") await removeDocs(pick.name);
}
