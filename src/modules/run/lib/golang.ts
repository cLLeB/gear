/**
 * `go run file.go` compiles that one file, so a program split across several
 * files of package main fails with "undefined: helper". When the file has
 * sibling package-main files, run the package (`go run .`) instead.
 */

/** Other non-test .go files next to `fileName` in its folder. */
export function goSiblings(fileName: string, names: string[]): string[] {
  return names.filter((n) => n !== fileName && n.endsWith(".go") && !n.endsWith("_test.go"));
}

/** Whether a Go source declares `package main`. */
export function isPackageMain(source: string): boolean {
  // Skip comments and build tags above the package clause.
  const stripped = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return /^\s*package\s+main\b/m.test(stripped);
}

/** `go run .` when the package spans files, else the single-file command. */
export function goCommand(fileSource: string, siblingSources: string[], singleFile: string): string {
  if (!isPackageMain(fileSource)) return singleFile;
  return siblingSources.some(isPackageMain) ? "go run ." : singleFile;
}
