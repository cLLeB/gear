// Current runtime and tool versions for the templates Gear writes
// (Dockerfiles, CI workflows, dev containers). Sources: endoflife.date for
// supported release cycles, GitHub releases for action majors. Shared by the
// app and scripts/update-catalogs.mjs, so: plain erasable TypeScript only.

export interface Versions {
  generatedAt: string;
  /** Newest Node.js LTS major, e.g. "26". */
  node: string;
  /** Newest supported Python, e.g. "3.15". */
  python: string;
  /** The two newest supported Pythons, oldest first, for CI matrices. */
  pythonMatrix: string[];
  postgres: string;
  go: string;
  /** Newest Java LTS (Temurin), e.g. "25". */
  java: string;
  /** Newest Debian codename, e.g. "Trixie". */
  debian: string;
  /** Latest major tag per GitHub Action, e.g. { "actions/checkout": "v7" }. */
  actions: Record<string, string>;
}

export const ACTION_REPOS = [
  "actions/checkout",
  "actions/setup-node",
  "actions/setup-python",
  "actions/setup-go",
  "actions/setup-java",
  "Swatinem/rust-cache",
] as const;

interface Release {
  name: string;
  codename?: string | null;
  label?: string;
  isLts?: boolean;
  isEol?: boolean;
  releaseDate?: string;
}

type GetJson = (url: string) => Promise<unknown>;

export async function resolveVersions(getJson: GetJson, today = new Date().toISOString().slice(0, 10)): Promise<Versions> {
  const cycles = async (product: string): Promise<Release[]> =>
    ((await getJson(`https://endoflife.date/api/v1/products/${product}/`)) as { result: { releases: Release[] } }).result.releases;
  const alive = (r: Release) => !r.isEol && (!r.releaseDate || r.releaseDate <= today);
  const [node, python, postgres, go, java, debian] = await Promise.all([
    cycles("nodejs").then((r) => r.filter((x) => alive(x) && x.isLts)),
    cycles("python").then((r) => r.filter(alive)),
    cycles("postgresql").then((r) => r.filter(alive)),
    cycles("go").then((r) => r.filter(alive)),
    cycles("eclipse-temurin").then((r) => r.filter((x) => alive(x) && x.isLts)),
    cycles("debian").then((r) => r.filter(alive)),
  ]);
  // Fetched together, stored in a fixed order so regenerated snapshots diff cleanly.
  const majors = await Promise.all(
    ACTION_REPOS.map(async (repo) => {
      const rel = (await getJson(`https://api.github.com/repos/${repo}/releases/latest`)) as { tag_name: string };
      return `v${String(rel.tag_name).replace(/^v/, "").split(".")[0]}`;
    }),
  );
  const actions: Record<string, string> = Object.fromEntries(ACTION_REPOS.map((repo, i) => [repo, majors[i]]));
  const first = (list: Release[], what: string) => {
    if (!list[0]) throw new Error(`no supported ${what} release`);
    return list[0];
  };
  const deb = first(debian, "debian");
  return {
    generatedAt: today,
    node: first(node, "nodejs").name,
    python: first(python, "python").name,
    pythonMatrix: python.slice(0, 2).map((r) => r.name).reverse(),
    postgres: first(postgres, "postgresql").name,
    go: first(go, "go").name,
    java: first(java, "eclipse-temurin").name,
    debian: deb.codename || deb.label || deb.name,
    actions,
  };
}
