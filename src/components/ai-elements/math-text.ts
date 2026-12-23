// Models write maths as \( … \), \[ … \], $$ … $$ and $ … $. The renderer
// takes only $$, because a single $ is usually money or a shell variable.

import { useEffect, useState } from "react";
import type { MathPlugin } from "@streamdown/math";

const MARK = "$$";

/** Looks like a formula and not like "$5 and $6" or "$HOME/$USER". */
const formula = (s: string) => /[\\^_=+]|^[a-zA-Z]$|^[a-zA-Z]\s*[<>*/-]/.test(s) && !/^[A-Z_]{2,}\b/.test(s) && !/^\d[\d.,]*\s/.test(s);

export function withMath(text: string): string {
  if (!/\$|\\[([]/.test(text)) return text;
  // Code stays as it is.
  return text
    .split(/(^ {0,3}(?:```|~~~)[\s\S]*?(?:^ {0,3}(?:```|~~~)[ \t]*$|$(?![\s\S]))|`+[^`\n]*`+)/m)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => [MARK, m.trim(), MARK].join("\n"))
            .replace(/\\\(([\s\S]+?)\\\)/g, (_, m: string) => MARK + m.trim() + MARK)
            .replace(/(?<![\\$\w])\$(?![\s$])([^$\n]{1,200}?)(?<![\s\\])\$(?![\w$])/g, (all, m: string) => (formula(m) ? MARK + m + MARK : all)),
    )
    .join("");
}

let loading: Promise<MathPlugin> | null = null;
let ready: MathPlugin | null = null;

/** The formula renderer, fetched the first time a message has maths in it. */
export function useMath(text: string): MathPlugin | null {
  const needed = text.includes("$$");
  const [plugin, setPlugin] = useState(ready);
  useEffect(() => {
    if (!needed || plugin) return;
    let gone = false;
    loading ??= Promise.all([import("@streamdown/math"), import("katex/dist/katex.min.css")]).then(([m]) => (ready = m.createMathPlugin({ singleDollarTextMath: false })));
    void loading.then((p) => !gone && setPlugin(p)).catch(() => (loading = null));
    return () => {
      gone = true;
    };
  }, [needed, plugin]);
  return needed ? plugin : null;
}
