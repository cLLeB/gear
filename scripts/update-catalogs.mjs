#!/usr/bin/env node
// Regenerates the offline snapshots Gear falls back to when it cannot reach
// the live sources: the AI model catalog (models.dev) and the runtime / tool
// versions used by templates (endoflife.date, GitHub releases).
//
//   node scripts/update-catalogs.mjs      (Node 23.6+ runs the .ts imports)
//
// Gear refreshes both itself at runtime; these files only matter offline and
// on first launch. The release workflow runs this before building.

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { CATALOG_URL, trimCatalog } from "../src/modules/ai/catalog/trim.ts";
import { resolveVersions } from "../src/lib/versions/resolve.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function getJson(url) {
  const headers = { "user-agent": "gear-catalog-update" };
  if (process.env.GITHUB_TOKEN && url.startsWith("https://api.github.com/")) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const today = new Date().toISOString().slice(0, 10);
const [api, versions] = await Promise.all([getJson(CATALOG_URL), resolveVersions(getJson, today)]);
const models = { source: "https://models.dev", generatedAt: today, providers: trimCatalog(api) };

await writeFile(join(root, "src/modules/ai/catalog/snapshot.json"), JSON.stringify(models) + "\n");
await writeFile(join(root, "src/lib/versions/snapshot.json"), JSON.stringify(versions, null, 2) + "\n");

const counts = Object.entries(models.providers).map(([p, m]) => `${p} ${m.length}`).join(", ");
console.log(`models: ${counts}\nversions: ${JSON.stringify(versions)}`);
