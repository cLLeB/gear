// Runs in a page of the browser pane while the user picks an element for the
// AI: highlights what is under the mouse, and on click describes it. The
// result leaves as a `gear-pick:` navigation, which Gear cancels and reads.
// TOKEN and STOP are filled in by the backend.
(() => {
  const TOKEN = "__TOKEN__";
  window.__gearPickStop?.();
  if ("__STOP__" === "true") return;

  const box = document.createElement("div");
  const tag = document.createElement("div");
  box.style.cssText = "all:initial;position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #2dd4bf;background:rgba(45,212,191,.15);border-radius:3px;display:none";
  tag.style.cssText = "all:initial;position:fixed;z-index:2147483647;pointer-events:none;background:#134e4a;color:#ccfbf1;font:12px/1.4 ui-monospace,monospace;padding:2px 6px;border-radius:4px;display:none;max-width:90vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis";
  document.documentElement.append(box, tag);
  const cursor = document.documentElement.style.cursor;
  document.documentElement.style.cursor = "crosshair";
  let el = null;

  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s);
  const name = (e) => {
    const cls = [...e.classList].filter((c) => !/[:[\]/]/.test(c)).slice(0, 2);
    return e.localName + (e.id ? "#" + e.id : cls.map((c) => "." + c).join(""));
  };
  // Shortest path that finds only this element.
  const selector = (e) => {
    const parts = [];
    for (let n = e; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      let s = n.localName;
      const test = n.getAttribute("data-testid");
      if (n.id && !/\d{4,}/.test(n.id)) s = "#" + esc(n.id);
      else if (test) s += '[data-testid="' + test.replace(/"/g, '\\"') + '"]';
      else {
        const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.localName === n.localName) : [];
        if (same.length > 1) s += ":nth-of-type(" + (same.indexOf(n) + 1) + ")";
      }
      parts.unshift(s);
      try {
        if (document.querySelectorAll(parts.join(" > ")).length === 1) break;
      } catch {}
    }
    return parts.join(" > ");
  };
  // The components that drew it, and the source file where a dev build says so.
  const source = (e) => {
    const chain = [];
    let file = null;
    const see = (n) => n && !chain.includes(n) && chain.length < 6 && chain.push(n);
    for (let n = e; n && chain.length < 6; n = n.parentElement) {
      const key = Object.keys(n).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (key) {
        for (let f = n[key]; f && chain.length < 6; f = f.return) {
          if (!file && f._debugSource) file = f._debugSource.fileName + ":" + f._debugSource.lineNumber;
          const t = f.type && (f.type.render || f.type.type || f.type);
          if (typeof t === "function") see(t.displayName || t.name);
        }
        break;
      }
      const vue = n.__vueParentComponent;
      if (vue) {
        for (let c = vue; c; c = c.parent) {
          file ??= c.type.__file || null;
          see(c.type.name || c.type.__name);
        }
        break;
      }
      if (n.__svelte_meta && n.__svelte_meta.loc) {
        file = n.__svelte_meta.loc.file + ":" + n.__svelte_meta.loc.line;
        break;
      }
    }
    return { components: chain, file };
  };
  const show = (e) => {
    el = e;
    const r = e.getBoundingClientRect();
    Object.assign(box.style, { display: "block", left: r.left - 2 + "px", top: r.top - 2 + "px", width: r.width + "px", height: r.height + "px" });
    tag.textContent = name(e) + "  " + Math.round(r.width) + "×" + Math.round(r.height);
    Object.assign(tag.style, { display: "block", left: Math.max(4, Math.min(r.left, innerWidth - 220)) + "px", top: (r.top > 28 ? r.top - 26 : Math.min(r.bottom + 6, innerHeight - 26)) + "px" });
  };
  const send = (data) => {
    stop();
    location.href = "gear-pick:" + TOKEN + ":" + encodeURIComponent(JSON.stringify(data));
  };
  const describe = (e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    const styles = {};
    for (const p of ["display", "position", "color", "background-color", "font-family", "font-size", "font-weight", "line-height", "margin", "padding", "border", "border-radius", "gap", "justify-content", "align-items", "opacity"]) {
      const v = cs.getPropertyValue(p);
      if (v && !/^(normal|none|auto|0px|static|1|rgba\(0, 0, 0, 0\)|0px none .*)$/.test(v)) styles[p] = v.slice(0, 120);
    }
    // Passwords and typed text stay in the page.
    const copy = e.cloneNode(true);
    for (const i of [copy, ...copy.querySelectorAll("*")]) if (/^(input|textarea)$/.test(i.localName)) i.removeAttribute("value"), i.localName === "textarea" && (i.textContent = "");
    copy.querySelectorAll("script,style").forEach((x) => x.remove());
    return { url: location.href, name: name(e), selector: selector(e), text: /^(input|textarea)$/.test(e.localName) ? "" : (e.innerText || "").trim().slice(0, 400), html: copy.outerHTML.slice(0, 4000), width: Math.round(r.width), height: Math.round(r.height), viewport: innerWidth + "x" + innerHeight, styles, ...source(e) };
  };
  const on = {
    mousemove: (e) => {
      const t = document.elementFromPoint(e.clientX, e.clientY);
      if (t && t !== el) show(t);
    },
    click: (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.isTrusted) return;
      const t = document.elementFromPoint(e.clientX, e.clientY) || el;
      if (t) send(describe(t));
    },
    keydown: (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      send({ cancelled: true });
    },
  };
  const swallow = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const quiet = ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"];
  for (const k in on) addEventListener(k, on[k], true);
  for (const k of quiet) addEventListener(k, swallow, true);
  const stop = (window.__gearPickStop = () => {
    for (const k in on) removeEventListener(k, on[k], true);
    for (const k of quiet) removeEventListener(k, swallow, true);
    box.remove();
    tag.remove();
    document.documentElement.style.cursor = cursor;
    delete window.__gearPickStop;
  });
})();
