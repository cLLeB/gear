// Keeps the page's recent console messages, errors and failed requests where
// the agent's browser tools can read them. Does nothing until it is wanted:
// wrapping the console changes the line numbers devtools shows.
(() => {
  const ON = __ON__;
  const FLAG = "gear-agent-watch";
  const KEY = Symbol.for("gear.watch");
  let wanted = ON;
  try {
    wanted = wanted || sessionStorage.getItem(FLAG) === "1";
  } catch {}
  if (!wanted || window[KEY] || window.top !== window) return;
  const log = [];
  Object.defineProperty(window, KEY, { value: log });
  const text = (v) => {
    if (typeof v === "string") return v;
    if (v instanceof Error) return v.stack || `${v.name}: ${v.message}`;
    try {
      return JSON.stringify(v) ?? String(v);
    } catch {
      return String(v);
    }
  };
  const add = (level, message) => {
    log.push({ level, message: String(message).slice(0, 2000), at: Date.now() });
    if (log.length > 300) log.splice(0, log.length - 300);
  };
  for (const level of ["error", "warn", "info", "log", "debug"]) {
    const real = console[level];
    if (typeof real !== "function") continue;
    console[level] = function (...args) {
      try {
        add(level, args.map(text).join(" "));
      } catch {}
      return real.apply(this, args);
    };
  }
  addEventListener(
    "error",
    (e) => {
      const el = e.target;
      if (el && el !== window && (el.src || el.href)) add("error", `Failed to load ${el.src || el.href}`);
      else add("error", `${e.message || "Error"}${e.filename ? ` (${e.filename}:${e.lineno}:${e.colno})` : ""}${e.error && e.error.stack ? `\n${e.error.stack}` : ""}`);
    },
    true,
  );
  addEventListener("unhandledrejection", (e) => add("error", `Unhandled rejection: ${text(e.reason)}`));
  const fetchWas = window.fetch;
  if (typeof fetchWas === "function")
    window.fetch = async function (...args) {
      const what = args[0] && args[0].url ? args[0].url : String(args[0]);
      const how = (args[1] && args[1].method) || (args[0] && args[0].method) || "GET";
      try {
        const r = await fetchWas.apply(this, args);
        if (!r.ok) add("network", `${how} ${what} → ${r.status} ${r.statusText}`);
        return r;
      } catch (err) {
        add("network", `${how} ${what} failed: ${err && err.message}`);
        throw err;
      }
    };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.addEventListener("loadend", () => {
      if (this.status === 0 || this.status >= 400) add("network", `${method} ${url} → ${this.status || "failed"}`);
    });
    return open.call(this, method, url, ...rest);
  };
})();
