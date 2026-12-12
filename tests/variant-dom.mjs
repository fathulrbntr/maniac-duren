// Minimal DOM adapter for real form handlers. It does not render screenshots.
const decode = (s) =>
  String(s).replace(
    /&(amp|lt|gt|quot|#39);/g,
    (_, x) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[x],
  );
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const dataAttribute = (s) =>
  "data-" + String(s).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
export function eventTarget() {
  const target = new EventTarget();
  return {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
}
export class Node {
  constructor(tag = "div", attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.attrs = attrs;
    this.children = [];
    this.listeners = {};
    this.dataset = new Proxy(
      Object.fromEntries(
        Object.entries(attrs)
          .filter(([k]) => k.startsWith("data-"))
          .map(([k, v]) => [camel(k.slice(5)), v]),
      ),
      {
        set: (target, key, value) => {
          target[key] = String(value);
          this.attrs[dataAttribute(key)] = String(value);
          return true;
        },
        deleteProperty: (target, key) => {
          delete target[key];
          delete this.attrs[dataAttribute(key)];
          return true;
        },
      },
    );
    this.hidden = "hidden" in attrs;
    this.disabled = "disabled" in attrs;
    this.checked = "checked" in attrs;
    this.required = "required" in attrs;
    this._text = "";
    this._value = attrs.value;
    this.classList = {
      add: (...x) => (this.attrs.class = [this.attrs.class || "", ...x].join(" ")),
      toggle: () => {},
    };
  }
  get parentNode() {
    return this.parent || null;
  }
  get id() {
    return this.attrs.id || "";
  }
  set id(value) {
    this.attrs.id = String(value);
  }
  get open() {
    return this.hasAttribute("open");
  }
  set open(value) {
    if (value) this.setAttribute("open", "");
    else this.removeAttribute("open");
  }
  get className() {
    return this.attrs.class || "";
  }
  set className(value) {
    this.attrs.class = String(value);
  }
  get cells() {
    return this.tagName === "TR"
      ? this.children.filter((child) => ["TD", "TH"].includes(child.tagName))
      : undefined;
  }
  get colSpan() {
    return Math.max(1, Number.parseInt(this.attrs.colspan, 10) || 1);
  }
  get nextSibling() {
    return this.parent?.children[this.parent.children.indexOf(this) + 1] || null;
  }
  dispatchEvent(event) {
    const target = this;
    for (let node = this; node; node = event.bubbles ? node.parent : null) {
      const e = {
        type: event.type,
        detail: event.detail,
        target,
        currentTarget: node,
        preventDefault() {},
      };
      node["on" + event.type]?.(e);
      for (const fn of node.listeners[event.type] || []) fn(e);
    }
    return true;
  }
  get name() {
    return this.attrs.name || "";
  }
  get type() {
    return this.attrs.type || "";
  }
  set type(value) {
    this.attrs.type = String(value);
  }
  set type(value) {
    this.attrs.type = String(value);
  }
  get options() {
    return this.querySelectorAll("option");
  }
  get value() {
    if (this._value !== undefined) return String(this._value);
    if (this.tagName === "SELECT")
      return (
        (
          this.options.find((o) => "selected" in o.attrs) ||
          this.options.find((o) => !o.disabled)
        )?.value || ""
      );
    if (this.tagName === "OPTION") return this.textContent;
    return "";
  }
  set value(x) {
    this._value = String(x);
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(x) {
    this._text = String(x);
    this.children = [];
  }
  get elements() {
    const namedItem = (name) => {
      const nodes = this.querySelectorAll(`[name="${name}"]`);
      if (nodes.length <= 1) return nodes[0] || null;
      Object.defineProperty(nodes, "value", {
        get: () => nodes.find((node) => node.checked)?.value || "",
      });
      return nodes;
    };
    return new Proxy(
      { namedItem },
      { get: (target, key) => (key in target ? target[key] : namedItem(key)) },
    );
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k.startsWith("data-")) this.dataset[camel(k.slice(5))] = String(v);
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  removeAttribute(k) {
    delete this.attrs[k];
    if (k.startsWith("data-")) delete this.dataset[camel(k.slice(5))];
  }
  hasAttribute(k) {
    return k in this.attrs;
  }
  matches(selector) {
    if (selector.includes(","))
      return selector.split(",").some((part) => this.matches(part.trim()));
    const tag = selector.match(/^[a-z]+/i)?.[0];
    if (tag && tag.toUpperCase() !== this.tagName) return false;
    const cl = selector.match(/\.([\w-]+)/);
    if (cl && !(this.attrs.class || "").split(" ").includes(cl[1])) return false;
    const id = selector.match(/#([\w-]+)/);
    if (id && this.attrs.id !== id[1]) return false;
    for (const m of selector.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)) {
      if (!(m[1] in this.attrs) || (m[2] !== undefined && this.attrs[m[1]] !== m[2]))
        return false;
    }
    return true;
  }
  closest(selector) {
    return this.matches(selector) ? this : this.parent?.closest(selector) || null;
  }
  querySelectorAll(selector) {
    const found = [];
    const walk = (node) => {
      for (const c of node.children) {
        if (
          selector.split(",").some((part) => {
            const chain = part.trim().split(/\s+/);
            if (!c.matches(chain.pop())) return false;
            let a = c.parent;
            while (chain.length) {
              const direct = chain.at(-1) === ">";
              if (direct) chain.pop();
              const last = chain.pop();
              if (direct && !a?.matches(last)) return false;
              while (a && !a.matches(last)) a = a.parent;
              if (!a) return false;
              a = a.parent;
            }
            return true;
          })
        )
          found.push(c);
        walk(c);
      }
    };
    walk(this);
    return found;
  }
  querySelector(s) {
    return this.querySelectorAll(s)[0] || null;
  }
  get innerHTML() {
    const escape = (value) =>
      String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;");
    return (
      escape(this._text) +
      this.children
        .map((child) => {
          const tag = child.tagName.toLowerCase();
          const attrs = Object.entries(child.attrs)
            .map(([key, value]) => " " + key + '="' + escape(value) + '"')
            .join("");
          const open = "<" + tag + attrs + ">";
          return ["input", "img", "br", "hr"].includes(tag)
            ? open
            : open + child.innerHTML + "</" + tag + ">";
        })
        .join("")
    );
  }
  set innerHTML(html) {
    this.children = [];
    this._text = "";
    const stack = [this];
    const voids = ["INPUT", "IMG", "BR", "HR"];
    for (const token of html.matchAll(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g)) {
      const raw = token[0];
      if (raw.startsWith("<!--")) continue;
      if (raw.startsWith("</")) {
        stack.pop();
        continue;
      }
      if (raw[0] === "<") {
        const match = raw.match(/^<([\w-]+)([\s\S]*?)\/?\s*>$/);
        if (!match) continue;
        const attrs = {};
        for (const m of match[2].matchAll(
          /([\w-]+)(?:="([^"]*)"|'([^']*)'|=([^\s>]+))?/g,
        ))
          attrs[m[1]] = decode(m[2] ?? m[3] ?? m[4] ?? "");
        const n = new Node(match[1], attrs);
        n.parent = stack.at(-1);
        n.parent.children.push(n);
        if (!voids.includes(n.tagName) && !raw.endsWith("/>")) stack.push(n);
      } else stack.at(-1)._text += decode(raw);
    }
  }
  insertAdjacentHTML(position, html) {
    if (!["afterbegin", "beforeend"].includes(position))
      throw Error("Unsupported insertion position");
    const fragment = new Node();
    fragment.innerHTML = html;
    const reference = position === "afterbegin" ? this.children[0] : null;
    for (const child of [...fragment.children]) this.insertBefore(child, reference);
  }
  before(...nodes) {
    for (const node of nodes) this.parent?.insertBefore(node, this);
  }
  after(...nodes) {
    if (!this.parent) return;
    const next = this.parent.children[this.parent.children.indexOf(this) + 1];
    for (const node of nodes) this.parent.insertBefore(node, next);
  }
  toggleAttribute(name, force = !this.hasAttribute(name)) {
    if (force) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return force;
  }
  get selectedOptions() {
    return this.options.filter((option) => option.value === this.value);
  }
  insertBefore(node, reference) {
    if (node === reference) return node;
    if (reference && reference.parent !== this) throw Error("Reference is not a child");
    if (node.parent) {
      const index = node.parent.children.indexOf(node);
      if (index >= 0) node.parent.children.splice(index, 1);
    }
    const index = reference ? this.children.indexOf(reference) : this.children.length;
    node.parent = this;
    this.children.splice(index, 0, node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) this.insertBefore(node, null);
  }
  prepend(...nodes) {
    const first = this.children[0] || null;
    for (const node of nodes) this.insertBefore(node, first);
  }
  contains(node) {
    for (let item = node; item; item = item.parent) if (item === this) return true;
    return false;
  }
  replaceWith(node) {
    this.before(node);
    this.remove();
  }
  remove() {
    if (this.parent) {
      this.parent.children = this.parent.children.filter((n) => n !== this);
      this.parent = null;
    }
  }
  showModal() {
    this.closed = false;
    this.setAttribute("open", "");
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  removeEventListener(type, fn) {
    this.listeners[type] = (this.listeners[type] || []).filter(
      (listener) => listener !== fn,
    );
  }
  focus() {
    Node.activeElement = this;
  }
  select() {
    this.textSelected = true;
  }
  async fire(type) {
    const event = { target: this, currentTarget: this, preventDefault() {} };
    await this["on" + type]?.(event);
    for (const fn of this.listeners[type] || []) await fn(event);
  }
  checkValidity() {
    return !this.required || !!this.value;
  }
  reportValidity() {
    return this.checkValidity();
  }
  close() {
    this.closed = true;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  }
}
export class FormDataAdapter {
  constructor(form) {
    this.form = form;
  }
  *[Symbol.iterator]() {
    for (const c of this.form.querySelectorAll("input,select")) {
      if (
        !c.name ||
        c.disabled ||
        c.closest("fieldset[disabled]") ||
        ((c.type === "checkbox" || c.type === "radio") && !c.checked)
      )
        continue;
      let a = c.parent,
        disabled = false;
      while (a) {
        disabled ||= a.disabled;
        a = a.parent;
      }
      if (!disabled) yield [c.name, c.value];
    }
  }
}
export function makeModal() {
  let latest;
  return {
    get latest() {
      return latest;
    },
    modal(title, html, submit = "Simpan") {
      const d = new Node("dialog", { open: "" });
      d.innerHTML = `<h2>${title}</h2><form>${html}<p id="form-error"></p><div class="modal-actions"><button type="button" class="close">Batal</button><button type="submit">${submit}</button></div></form>`;
      latest = d;
      return d;
    },
  };
}
