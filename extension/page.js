// Runs only in the extension's isolated world in the selected top-level document.
(() => {
  "use strict";
  if (globalThis.edgeAgentPage) return;
  const editableTypes = new Set(["text", "search", "email", "tel", "url", "number"]);
  const roles = new Set(["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "option", "combobox", "textbox"]);
  const ignoredTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME", "FRAME", "OBJECT", "EMBED"]);
  let shareKey;
  let refPrefix;
  let nextId;
  let ids;
  let controls;

  function normalize(text, limit = 160) {
    return (text || "").replace(/\s+/g, " ").trim().slice(0, limit);
  }

  function viewport() {
    const visual = window.visualViewport;
    return new DOMRectReadOnly(
      visual?.offsetLeft ?? 0, visual?.offsetTop ?? 0,
      visual?.width ?? window.innerWidth, visual?.height ?? window.innerHeight
    );
  }

  function intersects(rect, view) {
    const width = Math.min(rect.right, view.right) - Math.max(rect.left, view.left);
    const height = Math.min(rect.bottom, view.bottom) - Math.max(rect.top, view.top);
    return width > 0 && height > 0;
  }

  function childView(element, view, style) {
    if (element === document.body || element === document.documentElement ||
        (style.overflowX === "visible" && style.overflowY === "visible")) return view;
    const box = element.getBoundingClientRect();
    const clipped = { left: view.left, top: view.top, right: view.right, bottom: view.bottom };
    if (style.overflowX !== "visible") {
      clipped.left = Math.max(view.left, box.left + element.clientLeft);
      clipped.right = Math.min(view.right, box.left + element.clientLeft + element.clientWidth);
    }
    if (style.overflowY !== "visible") {
      clipped.top = Math.max(view.top, box.top + element.clientTop);
      clipped.bottom = Math.min(view.bottom, box.top + element.clientTop + element.clientHeight);
    }
    return clipped;
  }

  function visibleRect(element, view) {
    const style = getComputedStyle(element);
    if (style.visibility !== "visible" || style.display === "none" ||
        style.pointerEvents === "none" || Number(style.opacity) <= .01) return null;
    for (const rect of element.getClientRects()) if (intersects(rect, view)) return rect;
    return null;
  }

  function excluded(element) {
    if (ignoredTags.has(element.tagName) || element.hidden || element.inert ||
        element.getAttribute("aria-hidden") === "true") return true;
    if (element instanceof HTMLInputElement && ["password", "file", "hidden"].includes(element.type)) return true;
    return /(?:^|\s)(?:current-password|new-password|one-time-code|cc-\S+)(?:\s|$)/i.test(element.autocomplete || "");
  }

  function editable(element) {
    return (element instanceof HTMLInputElement && editableTypes.has(element.type)) ||
      element instanceof HTMLTextAreaElement || element.isContentEditable;
  }

  function scrollable(element, style) {
    return element !== document.scrollingElement && element.clientHeight > 0 &&
      element.scrollHeight > element.clientHeight + 1 && ["auto", "scroll", "overlay"].includes(style.overflowY);
  }

  function kind(element, style) {
    if (element instanceof HTMLSelectElement) return "select";
    if (editable(element)) return "textbox";
    if (element instanceof HTMLInputElement) {
      return ["checkbox", "radio", "button", "submit", "reset", "range", "date", "time", "color"].includes(element.type)
        ? element.type : null;
    }
    const role = element.getAttribute("role")?.trim().toLowerCase();
    if (element instanceof HTMLAnchorElement && element.hasAttribute("href")) {
      return ["http:", "https:"].includes(element.protocol) ? "link" : null;
    }
    if (element.tagName === "BUTTON" || element.tagName === "SUMMARY") return "button";
    if (roles.has(role)) return role;
    if (scrollable(element, style)) return "scroll-region";
    if (element.hasAttribute("onclick") || element.tabIndex >= 0) return "control";
    return null;
  }

  function nameOf(element, role) {
    const labelled = (element.getAttribute("aria-labelledby") || "").trim().split(/\s+/)
      .map(id => id && element.getRootNode().getElementById?.(id)?.textContent).filter(Boolean).join(" ");
    const label = Array.from(element.labels || [], item => {
      if (!item.contains(element)) return item.innerText;
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      const parts = [];
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (!parent.closest("input, textarea, select, button, [hidden], [aria-hidden=true]")) parts.push(walker.currentNode.nodeValue);
      }
      return parts.join(" ");
    }).join(" ");
    const buttonText = (element instanceof HTMLInputElement && ["submit", "button", "reset"].includes(element.type))
      ? element.value : "";
    const text = editable(element) || element instanceof HTMLSelectElement || role === "scroll-region" ? "" : element.innerText;
    return normalize(labelled || element.getAttribute("aria-label") || label || buttonText || text ||
      element.getAttribute("alt") || element.title || element.getAttribute("placeholder") || element.name ||
      (role === "scroll-region" ? "Scrollable panel" : element.localName));
  }

  function signature(element, role, name) {
    return JSON.stringify([role, name, element instanceof HTMLAnchorElement ? element.href : "",
      element.formAction || "", element.form?.action || ""]);
  }

  function snapshot() {
    const view = viewport();
    const found = new Map();
    const elements = [];
    const words = [];
    let chars = 0, optionChars = 0, visited = 0, truncated = false;
    const range = document.createRange();
    const stack = document.body ? [{ node: document.body, clip: view }] : [];
    while (stack.length) {
      if (++visited > 30000) { truncated = true; break; }
      const { node, clip } = stack.pop();
      if (node.nodeType === Node.TEXT_NODE) {
        const value = normalize(node.textContent, 10000);
        if (!value) continue;
        range.selectNodeContents(node);
        if (![...range.getClientRects()].some(rect => intersects(rect, clip))) continue;
        if (chars >= 10000) { truncated = true; continue; }
        const piece = value.slice(0, 10000 - chars);
        if (piece.length < value.length) truncated = true;
        words.push(piece);
        chars += piece.length + 1;
        continue;
      }
      if (!(node instanceof Element) || excluded(node)) continue;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.contentVisibility === "hidden" || Number(style.opacity) <= .01) continue;
      const role = kind(node, style);
      if (role && visibleRect(node, clip)) {
        if (elements.length < 150) {
          const name = nameOf(node, role);
          const identity = signature(node, role, name);
          let entry = ids.get(node);
          if (!entry || entry.signature !== identity) {
            entry = { ref: refPrefix + (++nextId), signature: identity };
            ids.set(node, entry);
          }
          found.set(entry.ref, { node, signature: identity });
          const item = { ref: entry.ref, role, name };
          if (scrollable(node, style)) item.scrollable = true;
          if (node.matches(":disabled, [aria-disabled=true]")) item.disabled = true;
          if (node instanceof HTMLInputElement && ["checkbox", "radio"].includes(node.type)) item.checked = node.checked;
          if (node instanceof HTMLSelectElement) {
            item.options = [];
            item.selected = [];
            for (const option of node.options) {
              if (item.options.length >= 100 || optionChars >= 18000) { truncated = true; break; }
              const label = normalize(option.label);
              item.options.push(label);
              if (option.selected) item.selected.push(label);
              optionChars += label.length + 1;
            }
          }
          elements.push(item);
        } else truncated = true;
      }
      if (style.visibility !== "visible" && !node.children.length) continue;
      if (editable(node) || node instanceof HTMLSelectElement) continue;
      const nextClip = childView(node, clip, style);
      if (nextClip.left >= nextClip.right || nextClip.top >= nextClip.bottom) continue;
      // Walk the composed tree. A slotted text node appears once, where the page renders it.
      const children = node instanceof HTMLSlotElement && node.assignedNodes().length
        ? node.assignedNodes({ flatten: true }) : (node.shadowRoot || node).childNodes;
      for (let i = children.length - 1; i >= 0; i--) {
        if (children[i].nodeType !== Node.TEXT_NODE || style.visibility === "visible") stack.push({ node: children[i], clip: nextClip });
      }
    }
    controls = found;
    return { title: document.title, page: location.origin + location.pathname, text: words.join("\n"), elements, truncated };
  }

  function resolveRef(ref) {
    const entry = controls.get(ref);
    const element = entry?.node;
    let parent = element;
    let clip = viewport();
    while (parent) {
      if (excluded(parent) || parent.matches(":disabled, [aria-disabled=true]")) throw new Error("This control is unavailable.");
      if (parent !== element) clip = childView(parent, clip, getComputedStyle(parent));
      parent = parent.assignedSlot || parent.parentElement || parent.getRootNode().host;
    }
    const rect = element?.isConnected && visibleRect(element, clip);
    const role = element?.isConnected && kind(element, getComputedStyle(element));
    if (!rect || clip.left >= clip.right || clip.top >= clip.bottom ||
        (element.checkVisibility && !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ||
        entry.signature !== signature(element, role, nameOf(element, role))) {
      throw new Error("This control has changed or is outside the viewport. Read the page for a current ref.");
    }
    const x = (Math.max(clip.left, rect.left) + Math.min(clip.right, rect.right)) / 2;
    const y = (Math.max(clip.top, rect.top) + Math.min(clip.bottom, rect.bottom)) / 2;
    const hit = element.getRootNode().elementFromPoint?.(x, y);
    if (!hit || !(hit === element || element.contains(hit) || hit.getRootNode().host === element)) {
      throw new Error("Another element covers this control. Read the page again.");
    }
    return element;
  }

  function fill(element, value) {
    if (!editable(element) || element.readOnly || element.getAttribute("aria-readonly") === "true" ||
        typeof value !== "string" || value.length > 4000) throw new Error("This tool needs an editable text field and at most 4000 characters.");
    if (!element.isContentEditable) {
      const sample = element.cloneNode(false);
      sample.value = value;
      if (sample.value !== value || (sample.maxLength >= 0 && value.length > sample.maxLength))
        throw new Error("The field could not accept the requested value.");
    }
    element.focus({ preventScroll: true });
    if (!element.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, composed: true, cancelable: true, inputType: "insertReplacementText", data: value
    }))) throw new Error("This field rejected the edit.");
    if (element.isContentEditable) element.textContent = value;
    else {
      const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
    }
    element.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: value }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  globalThis.edgeAgentPage = (key, name, args) => {
    if (key !== shareKey) {
      shareKey = key;
      refPrefix = crypto.randomUUID ? crypto.randomUUID() + "-" : Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-") + "-";
      nextId = 0;
      ids = new WeakMap();
      controls = new Map();
    }
    if (name === "edge_status") return { shared: true, site: location.origin, title: document.title };
    if (name === "edge_read_page") return snapshot();
    if (name === "edge_scroll") {
      if (!["up", "down"].includes(args.direction)) throw new Error("Choose up or down.");
      if (args.ref) {
        const pane = resolveRef(args.ref);
        if (!scrollable(pane, getComputedStyle(pane))) throw new Error("Use the ref of a scrollable panel.");
        const start = pane.scrollTop;
        pane.scrollBy({ top: pane.clientHeight * .8 * (args.direction === "up" ? -1 : 1), behavior: "instant" });
        return { moved: pane.scrollTop !== start, scrollY: pane.scrollTop };
      }
      const start = window.scrollY;
      window.scrollBy({ top: innerHeight * .8 * (args.direction === "up" ? -1 : 1), behavior: "instant" });
      return { moved: window.scrollY !== start, scrollY: window.scrollY };
    }
    const element = resolveRef(args.ref);
    if (name === "edge_click") {
      if (typeof element.click !== "function") throw new Error("This element cannot be clicked.");
      element.click();
    } else if (name === "edge_fill") fill(element, args.value);
    else if (name === "edge_select") {
      if (!(element instanceof HTMLSelectElement) || element.multiple) throw new Error("Choose a single-selection list.");
      const options = [...element.options].filter(option => normalize(option.label) === args.label);
      if (options.length !== 1 || options[0].matches(":disabled")) throw new Error("The option label must match one enabled option.");
      element.selectedIndex = options[0].index;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    } else throw new Error("Unknown action.");
    return { performed: name, ref: args.ref };
  };
})();
