// Runs in the page for the agent's browser tools: describes what is on it and
// acts on it. Sent with every call, so nothing of Gear's stays in the page
// but the numbers of the elements it named. Returns plain data.
(function gearPage(cmd) {
  const KEY = Symbol.for("gear.refs");
  if (!window[KEY]) Object.defineProperty(window, KEY, { value: { next: 1, byRef: new Map(), refs: new WeakMap() } });
  const store = window[KEY];
  const here = { url: location.href, host: location.host, title: document.title };
  // The page may have moved on since the user approved this.
  if (cmd.host !== undefined && location.host !== cmd.host) return { ...here, moved: true, error: `the page is now on ${location.host || location.href}` };

  const clean = (s, max = 160) => {
    const t = String(s ?? "").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
  };
  const refOf = (el) => {
    let r = store.refs.get(el);
    if (!r) {
      r = store.next++;
      store.refs.set(el, r);
      store.byRef.set(r, new WeakRef(el));
    }
    return r;
  };
  const visible = (el) => {
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ visibilityProperty: true, opacityProperty: false })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const tag = (el) => el.tagName.toLowerCase();
  const role = (el) => {
    const given = el.getAttribute("role");
    if (given) return given.split(" ")[0];
    const t = tag(el);
    if (t === "a") return el.hasAttribute("href") ? "link" : null;
    if (t === "button" || t === "summary") return "button";
    if (t === "select") return "combobox";
    if (t === "textarea") return "textbox";
    if (t === "img") return "image";
    if (/^h[1-6]$/.test(t)) return `heading ${t[1]}`;
    if (t === "input") return { checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", reset: "button", image: "button", file: "file input", hidden: null }[el.type] ?? (el.type in { hidden: 1 } ? null : "textbox");
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return "textbox";
    return null;
  };
  const labelOf = (el) => {
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      if (clean(t)) return clean(t);
    }
    const aria = el.getAttribute("aria-label");
    if (clean(aria)) return clean(aria);
    if (el.labels?.length) {
      // A label around its field also holds the field's own text (a list's options).
      const words = (n) => (n.nodeType === 3 ? n.textContent : n.nodeType !== 1 || /^(select|textarea|input|button|script|style)$/i.test(n.nodeName) ? " " : [...n.childNodes].map(words).join(""));
      const t = [...el.labels].map(words).join(" ");
      if (clean(t)) return clean(t);
    }
    const t = tag(el);
    if (t === "input" && /^(button|submit|reset)$/.test(el.type)) return clean(el.value || el.type);
    if (t === "img") return clean(el.alt);
    if (t === "input" || t === "select" || t === "textarea") return clean(el.placeholder || el.name || el.id);
    return clean(el.innerText ?? el.textContent) || clean(el.title) || clean(el.querySelector?.("img[alt]")?.alt) || clean(el.querySelector?.("svg title")?.textContent);
  };
  const ACTS = /^(link|button|textbox|combobox|checkbox|radio|slider|switch|tab|menuitem\w*|option|searchbox|spinbutton|treeitem|file input|listbox|gridcell)$/;
  const isSecret = (el) => el.type === "password" || /cc-|one-time-code|current-password|new-password/.test(el.getAttribute?.("autocomplete") ?? "");
  const stateOf = (el) => {
    const s = [];
    if (el.disabled || el.getAttribute("aria-disabled") === "true") s.push("disabled");
    if (el.checked || el.getAttribute("aria-checked") === "true") s.push("checked");
    const ex = el.getAttribute("aria-expanded");
    if (ex) s.push(ex === "true" ? "expanded" : "collapsed");
    if (el.getAttribute("aria-selected") === "true") s.push("selected");
    if (el.required) s.push("required");
    if (el.getAttribute("aria-invalid") === "true") s.push("invalid");
    if (el === document.activeElement) s.push("focused");
    return s;
  };

  function describe() {
    const lines = [];
    const max = cmd.maxChars ?? 20000;
    let size = 0;
    let cut = false;
    let hiddenFrames = 0;
    const push = (depth, line) => {
      if (cut) return;
      const l = `${"  ".repeat(Math.min(depth, 8))}${line}`;
      if (size + l.length > max) {
        cut = true;
        return;
      }
      lines.push(l);
      size += l.length + 1;
    };
    const walk = (node, depth) => {
      if (cut) return;
      if (node.nodeType === 3) {
        const t = clean(node.textContent, 400);
        if (t && !cmd.interactive) push(depth, t);
        return;
      }
      if (node.nodeType !== 1) return;
      const t = tag(node);
      if (/^(script|style|noscript|template|head|meta|link)$/.test(t)) return;
      if (node.getAttribute("aria-hidden") === "true" && !node.matches("a,button,input,select,textarea")) return;
      const contents = getComputedStyle(node).display === "contents";
      if (!contents && !visible(node)) {
        // A box without size can still hold visible children (floats, fixed menus).
        if (typeof node.checkVisibility === "function" && !node.checkVisibility({ visibilityProperty: true })) return;
      }
      // The field says its label.
      if (t === "label" && node.control) {
        if (node.contains(node.control)) walk(node.control, depth);
        return;
      }
      if (t === "svg" || t === "canvas") {
        const l = labelOf(node);
        if (l || t === "canvas") push(depth, `${t}${l ? ` "${l}"` : ""}`);
        return;
      }
      if (t === "iframe") {
        let doc = null;
        try {
          doc = node.contentDocument;
        } catch {}
        if (doc?.body) {
          push(depth, "frame:");
          walk(doc.body, depth + 1);
        } else hiddenFrames++;
        return;
      }
      const r = role(node);
      const acts = r && (ACTS.test(r) || node.hasAttribute("onclick"));
      if (acts) {
        const label = labelOf(node);
        const extra = [];
        if (r === "link") extra.push(`→ ${clean(node.getAttribute("href"), 120)}`);
        if (t === "select") extra.push(`value="${clean(node.selectedOptions?.[0]?.textContent)}" options: ${[...node.options].slice(0, 30).map((o) => clean(o.textContent, 40)).join(" | ")}`);
        else if (/^(textbox|searchbox|spinbutton|slider)$/.test(r)) {
          const v = "value" in node ? node.value : node.textContent;
          if (v) extra.push(isSecret(node) ? "value=(hidden)" : `value="${clean(v, 200)}"`);
        }
        const st = stateOf(node);
        push(depth, `[${refOf(node)}] ${r}${label ? ` "${label}"` : ""}${st.length ? ` (${st.join(", ")})` : ""}${extra.length ? ` ${extra.join(" ")}` : ""}`);
        // Text inside is in the label; controls nested in it still count.
        for (const inner of node.querySelectorAll("a[href],button,input,select,textarea")) if (inner !== node && role(inner) && visible(inner)) push(depth + 1, `[${refOf(inner)}] ${role(inner)} "${labelOf(inner)}"`);
        return;
      }
      if (r?.startsWith("heading")) {
        push(depth, `${"#".repeat(Number(r.split(" ")[1]) || 2)} ${labelOf(node)}`);
        for (const inner of node.querySelectorAll("a[href],button")) if (visible(inner)) push(depth + 1, `[${refOf(inner)}] ${role(inner)} "${labelOf(inner)}"`);
        return;
      }
      if (r === "image") {
        const l = labelOf(node);
        if (l && !cmd.interactive) push(depth, `image "${l}"`);
        return;
      }
      const named = /^(dialog|alertdialog|alert|navigation|main|form|region|status|menu|table|list|tablist)$/.test(r ?? "") || /^(dialog|nav|main|form|table)$/.test(t);
      // Elements that only act through a listener show up by their cursor.
      const own = [...node.childNodes].every((c) => c.nodeType === 3 || /^(span|b|i|em|strong|svg|img)$/i.test(c.nodeName));
      if (own && clean(node.textContent) && getComputedStyle(node).cursor === "pointer" && getComputedStyle(node.parentElement ?? node).cursor !== "pointer") {
        push(depth, `[${refOf(node)}] clickable "${labelOf(node)}"`);
        return;
      }
      if (own && !named && !cmd.interactive && !node.querySelector("svg,img")) {
        const text = clean(node.textContent, 600);
        if (text) push(depth, text);
        return;
      }
      let d = depth;
      if (named) {
        push(depth, `${r ?? t}${node.getAttribute("aria-label") ? ` "${clean(node.getAttribute("aria-label"))}"` : ""}:`);
        d++;
      }
      const kids = node.shadowRoot ? [...node.shadowRoot.childNodes, ...node.childNodes] : node.childNodes;
      for (const c of kids) walk(c, d);
    };
    const from = cmd.ref ? find() : document.body;
    if (from?.error) return from;
    if (from) walk(from, 0);
    return {
      ...here,
      content: lines.join("\n"),
      ...(cut ? { truncated: true } : {}),
      ...(hiddenFrames ? { frames_not_readable: hiddenFrames } : {}),
      scroll: { y: Math.round(scrollY), height: document.documentElement.scrollHeight, window: innerHeight },
    };
  }

  function find() {
    if (cmd.ref) {
      const el = store.byRef.get(cmd.ref)?.deref();
      if (!el || !el.isConnected) return { error: `element ${cmd.ref} is no longer on the page; read it again` };
      return el;
    }
    if (cmd.text) {
      const want = clean(cmd.text).toLowerCase();
      const all = [...document.querySelectorAll("a[href],button,input,select,textarea,summary,label,[role],[onclick],[tabindex]")].filter(visible);
      const hit = all.find((e) => labelOf(e).toLowerCase() === want) ?? all.find((e) => labelOf(e).toLowerCase().includes(want));
      if (hit) return (tag(hit) === "label" && hit.control) || hit;
      return { error: `nothing to act on is labelled "${cmd.text}"` };
    }
    return document.activeElement && document.activeElement !== document.body ? document.activeElement : { error: "say which element, by its number or text" };
  }

  const fire = (el, type, Ctor, init) => el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, view: window, ...init }));
  const setValue = (el, value) => {
    if (el.isContentEditable) {
      el.focus();
      const sel = getSelection();
      sel?.selectAllChildren(el);
      if (!document.execCommand?.("insertText", false, value)) el.textContent = value;
      fire(el, "input", InputEvent, { data: value, inputType: "insertText" });
      return;
    }
    // Frameworks watch the element's own setter; use the original one.
    const proto = tag(el) === "textarea" ? HTMLTextAreaElement.prototype : tag(el) === "select" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    fire(el, "input", InputEvent, { data: value, inputType: "insertText" });
    fire(el, "change", Event, {});
  };
  const pressKey = (el, key) => {
    const parts = key.split("+");
    const k = parts.pop() || "+";
    const mods = parts.map((p) => p.toLowerCase());
    const init = { key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, ctrlKey: mods.includes("ctrl"), shiftKey: mods.includes("shift"), altKey: mods.includes("alt"), metaKey: mods.includes("meta") || mods.includes("cmd") };
    const go = fire(el, "keydown", KeyboardEvent, init);
    if (go) {
      if (k === "Enter" && tag(el) === "input" && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
      else if ((k === "Enter" || k === " ") && el.matches("a[href],button,summary,[role=button]")) el.click();
    }
    fire(el, "keyup", KeyboardEvent, init);
  };

  function act() {
    if (cmd.action === "scroll") {
      if (cmd.ref || cmd.text) {
        const el = find();
        if (el.error) return el;
        el.scrollIntoView({ block: "center", behavior: "instant" });
      } else {
        const by = (cmd.amount ?? 1) * innerHeight * 0.85;
        if (cmd.value === "top") scrollTo(0, 0);
        else if (cmd.value === "bottom") scrollTo(0, document.documentElement.scrollHeight);
        else scrollBy(0, cmd.value === "up" ? -by : by);
      }
      return { ...here, ok: true, scroll: { y: Math.round(scrollY), height: document.documentElement.scrollHeight, window: innerHeight } };
    }
    if (cmd.action === "press" && !cmd.ref && !cmd.text) {
      pressKey(document.activeElement ?? document.body, cmd.value ?? "Enter");
      return { ...here, ok: true };
    }
    const el = find();
    if (el.error) return { ...here, ...el };
    const what = `${role(el) ?? tag(el)} "${labelOf(el)}"`;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return { ...here, error: `${what} is disabled` };
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const r = el.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0 };
    const over = document.elementFromPoint?.(at.clientX, at.clientY);
    const covered = over && !el.contains(over) && !over.contains(el) && !el.labels?.length ? `${tag(over)} "${labelOf(over)}"` : null;
    switch (cmd.action) {
      case "click":
        for (const [t, C] of [["pointerover", PointerEvent], ["mouseover", MouseEvent], ["pointerdown", PointerEvent], ["mousedown", MouseEvent]]) fire(el, t, C, { ...at, pointerType: "mouse", isPrimary: true, buttons: /down/.test(t) ? 1 : 0 });
        el.focus?.({ preventScroll: true });
        for (const [t, C] of [["pointerup", PointerEvent], ["mouseup", MouseEvent]]) fire(el, t, C, { ...at, pointerType: "mouse", isPrimary: true });
        el.click ? el.click() : fire(el, "click", MouseEvent, at);
        break;
      case "hover":
        for (const [t, C] of [["pointerover", PointerEvent], ["pointerenter", PointerEvent], ["mouseover", MouseEvent], ["mouseenter", MouseEvent], ["mousemove", MouseEvent]]) fire(el, t, C, { ...at, pointerType: "mouse", isPrimary: true });
        break;
      case "type":
        if (isSecret(el)) return { ...here, error: "Gear doesn't type passwords, card numbers or one-time codes; ask the user to fill that in" };
        if (el.type === "file") return { ...here, error: "files can't be chosen this way; ask the user to pick the file" };
        if (!("value" in el) && !el.isContentEditable) return { ...here, error: `${what} doesn't take text` };
        el.focus({ preventScroll: true });
        setValue(el, cmd.value ?? "");
        break;
      case "select": {
        if (tag(el) !== "select") return { ...here, error: `${what} isn't a drop-down list; click it instead` };
        const want = clean(cmd.value).toLowerCase();
        const o = [...el.options].find((x) => x.value === cmd.value || clean(x.textContent).toLowerCase() === want) ?? [...el.options].find((x) => clean(x.textContent).toLowerCase().includes(want));
        if (!o) return { ...here, error: `no option "${cmd.value}"; there are: ${[...el.options].map((x) => clean(x.textContent, 40)).join(" | ")}` };
        setValue(el, o.value);
        break;
      }
      case "press":
        el.focus?.({ preventScroll: true });
        pressKey(el, cmd.value ?? "Enter");
        break;
      default:
        return { ...here, error: `unknown action ${cmd.action}` };
    }
    if (cmd.action === "type" && cmd.submit) pressKey(el, "Enter");
    return { ...here, ok: true, did: `${cmd.action} ${what}`, ...(covered && cmd.action === "click" ? { note: `it is covered by ${covered}; the click may not be what a person could do` } : {}) };
  }

  try {
    switch (cmd.do) {
      case "read":
        return describe();
      case "act":
        return act();
      case "state":
        return { ...here, ready: document.readyState, found: cmd.text ? document.body?.innerText.toLowerCase().includes(cmd.text.toLowerCase()) : undefined };
      case "shot": {
        const el = cmd.ref ? find() : null;
        if (el?.error) return { ...here, ...el };
        el?.scrollIntoView({ block: "center", behavior: "instant" });
        const r = el?.getBoundingClientRect();
        return { ...here, dpr: devicePixelRatio || 1, x: r ? r.left + scrollX : scrollX, y: r ? r.top + scrollY : cmd.full ? 0 : scrollY, width: r ? r.width : innerWidth, height: r ? r.height : cmd.full ? Math.min(document.documentElement.scrollHeight, 6000) : innerHeight };
      }
      case "console": {
        const log = window[Symbol.for("gear.watch")];
        try {
          sessionStorage.setItem("gear-agent-watch", "1");
        } catch {}
        if (!log) return { ...here, started: true };
        const out = log.filter((m) => !cmd.level || (cmd.level === "error" ? /error|network/.test(m.level) : true)).slice(-(cmd.limit ?? 50));
        if (cmd.clear) log.length = 0;
        return { ...here, messages: out.map((m) => ({ level: m.level, message: m.message })) };
      }
      default:
        return { ...here, error: `unknown command ${cmd.do}` };
    }
  } catch (e) {
    return { ...here, error: String((e && e.message) || e) };
  }
})
