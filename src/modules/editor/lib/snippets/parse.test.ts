import { EditorState, type TransactionSpec } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { insertBody } from "./insert";
import { parseSnippetFile } from "./parse";

/** What ends up in the editor, with the first field's selection in brackets. */
function insert(body: string, vars = {}) {
  let state = EditorState.create({});
  const view = { get state() { return state; }, dispatch: (t: TransactionSpec) => (state = state.update(t).state) };
  insertBody(view as never, body, vars, 0, 0);
  const { from, to } = state.selection.main;
  const s = state.doc.toString();
  return `${s.slice(0, from)}[${s.slice(from, to)}]${s.slice(to)}`;
}

describe("snippet files", () => {
  it("reads comments, several prefixes and line arrays, with languages from the file or the scope", () => {
    const [a, b] = parseSnippetFile(`{ // mine\n "Log": { "prefix": ["cl", "log"], "body": ["a", "b"], "scope": "typescript, javascript", }, "Any": { "prefix": "x", "body": "y" } }`, "team.code-snippets", "project");
    expect(a).toMatchObject({ name: "Log", prefixes: ["cl", "log"], body: "a\nb", languages: ["typescript", "javascript"] });
    expect(b.languages).toEqual([]);
    expect(parseSnippetFile(`{"M":{"prefix":"m","body":"z"}}`, "python.json", "VS Code")[0].languages).toEqual(["python"]);
    expect(parseSnippetFile("not json", "a.json", "")).toEqual([]);
  });
});

describe("snippet bodies", () => {
  it("puts the first stop's text under the cursor, and mirrors it", () => {
    expect(insert("const ${1:name} = use($1);$0")).toBe("const [name] = use(name);");
    expect(insert("${2:b} ${1:a}")).toBe("b [a]");
  });
  it("keeps code that only looks like a template", () => {
    expect(insert("f() { return `\\${x} \\$1`; } $1")).toBe("f() { return `${x} $1`; } []");
    expect(insert("a ${ b } #{c}")).toBe("a ${ b } #{c}[]");
  });
  it("takes the first choice", () => {
    expect(insert("type: ${1|feat,fix|}!")).toBe("type: [feat]!");
  });
  it("fills in variables, defaults and transforms", () => {
    const vars = { TM_FILENAME_BASE: "user-card.list", TM_SELECTED_TEXT: "" };
    expect(insert("${TM_FILENAME_BASE} ${TM_SELECTED_TEXT:none} $NOPE", vars)).toBe("user-card.list none NOPE[]");
    expect(insert("${TM_FILENAME_BASE/(.*)\\..+$/${1:/pascalcase}/}", vars)).toBe("UserCard[]");
    expect(insert("${TM_FILENAME_BASE/[-.]/_/g}", vars)).toBe("user_card_list[]");
  });
  it("copes with stops inside stops", () => {
    expect(insert("f(${1:opts: { ${2:a} }})")).toBe("f([]opts: { a })");
  });
});
