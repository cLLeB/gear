/** Where matches are in text that lies in pieces: [piece, offset] of each start and end. */
export function matchesIn(pieces: readonly string[], query: string): { from: [number, number]; to: [number, number] }[] {
  const wanted = query.toLowerCase();
  const all = pieces.join("");
  const low = all.toLowerCase();
  // A few letters change length in lower case; then only the exact spelling is looked for.
  const [hay, needle] = low.length === all.length ? [low, wanted] : [all, query];
  const out: { from: [number, number]; to: [number, number] }[] = [];
  let piece = 0;
  let start = 0;
  const place = (at: number, end: boolean): [number, number] => {
    while (piece < pieces.length - 1 && (end ? at > start + pieces[piece].length : at >= start + pieces[piece].length)) start += pieces[piece++].length;
    return [piece, at - start];
  };
  for (let i = hay.indexOf(needle); needle && i >= 0 && out.length < 2_000; i = hay.indexOf(needle, i + needle.length)) out.push({ from: place(i, false), to: place(i + needle.length, true) });
  return out;
}

const BLOCK = "p,li,pre,h1,h2,h3,h4,h5,h6,td,th,blockquote,div,summary";

/** Every match in an element, also where bold or a link cuts it in two. */
export function rangesOf(root: HTMLElement, query: string): Range[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest("[data-no-find],textarea,style,script,svg") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const out: Range[] = [];
  let block: Element | null = null;
  let nodes: Text[] = [];
  const flush = () => {
    for (const m of matchesIn(nodes.map((n) => n.data), query)) {
      const r = document.createRange();
      r.setStart(nodes[m.from[0]], m.from[1]);
      r.setEnd(nodes[m.to[0]], m.to[1]);
      out.push(r);
    }
    nodes = [];
  };
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const b = n.parentElement?.closest(BLOCK) ?? null;
    if (b !== block) flush();
    block = b;
    nodes.push(n);
  }
  flush();
  return out;
}
