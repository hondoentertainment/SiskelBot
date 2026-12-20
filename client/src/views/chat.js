/**
 * Chat view for the SiskelBot SPA shell.
 *
 * default export: mount(el, ctx)
 * named exports:  parseSseLine, renderMarkdown, formatUsd
 *
 * The pure helpers are defined at the top so they can be imported and
 * unit-tested without JSDOM.
 */

import { renderChatSignals } from "./inspector-content.js";
import { viewStylesheetHref } from "./view-css.js";

const DEFAULT_API_BASE = "/api/v1";
const DEFAULT_WORKSPACE = "default";
const FALLBACK_MODEL_OPTIONS = ["llama3.2", "llama3.1", "gpt-4o-mini", "gpt-4o"];
const STARTER_PROMPTS = [
  "What can you help me with?",
  "Summarize the documents in this workspace.",
  "Help me plan my next task in three steps.",
];
const MODEL_STORAGE_KEY = "siskelbot:chat:model";
const SESSION_API_KEY = "siskelbot-api-key";
const SESSION_USER_API_KEY = "siskelbot-user-api-key";
const AUTH_ERROR = "Sign in, or add an API key.";
const CSS_HREF = viewStylesheetHref(import.meta.url, "chat.css");

function readSessionValue(key) {
  try {
    const v = globalThis.sessionStorage?.getItem(key);
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}

function spaAuthHeaders(base) {
  const headers = { ...(base || {}) };
  const apiKey = readSessionValue(SESSION_API_KEY);
  const userKey = readSessionValue(SESSION_USER_API_KEY);
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (userKey) headers["x-user-api-key"] = userKey;
  return headers;
}

function spaFetch(url, opts = {}) {
  return fetch(url, {
    ...opts,
    credentials: "include",
    headers: spaAuthHeaders(opts.headers),
  });
}

function normalizeModelList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const name = String(item || "").trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

function pushChatSignalsToInspector(signals) {
  try {
    const ins = globalThis.SiskelbotShell?.inspector;
    if (!ins) return;
    ins.setTitle?.("Last response");
    ins.setContent?.(renderChatSignals(signals));
  } catch { /* noop */ }
}

// ────────────────────────────────────────────────────────────────────
// Pure helpers (exported for tests)
// ────────────────────────────────────────────────────────────────────

/**
 * Parse a single line from an SSE stream.
 * Accepts:
 *   - "data: {json}"     → { type: "data", data: <parsed> }
 *   - "data: [DONE]"     → { type: "done", data: null }
 *   - "event: foo"       → { type: "event", data: "foo" }
 *   - blank / comment    → null
 * Malformed JSON returns { type: "data", data: "<raw string>" } for graceful degradation,
 * but JSON parse errors never throw.
 */
export function parseSseLine(line) {
  if (typeof line !== "string") return null;
  const trimmed = line.replace(/\r$/, "");
  if (!trimmed) return null;
  if (trimmed.startsWith(":")) return null; // SSE comment
  const colon = trimmed.indexOf(":");
  if (colon === -1) return null;
  const field = trimmed.slice(0, colon).trim();
  let value = trimmed.slice(colon + 1);
  if (value.startsWith(" ")) value = value.slice(1);
  if (field === "event") return { type: "event", data: value };
  if (field === "data") {
    if (value === "[DONE]") return { type: "done", data: null };
    try {
      return { type: "data", data: JSON.parse(value) };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Escape HTML entities in a string.
 */
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Escape a URL for use in an href attribute. Rejects javascript: / data:.
 */
function safeHref(url) {
  const s = String(url || "").trim();
  if (/^\s*javascript:/i.test(s)) return "#";
  if (/^\s*data:/i.test(s)) return "#";
  if (/^\s*vbscript:/i.test(s)) return "#";
  return escapeHtml(s);
}

/**
 * Render a minimal, safe subset of Markdown to HTML.
 * All user text is HTML-escaped first. Supports fenced code,
 * inline code, bold, italic, links, headings (#/##/###) and bullet lists.
 */
export function renderMarkdown(text) {
  if (text == null) return "";
  const src = String(text);

  // 1. Extract fenced code blocks first so their contents are left alone.
  const fences = [];
  let work = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, lang, body) => {
    const idx = fences.length;
    const langClass = lang ? ` class="lang-${escapeHtml(lang)}"` : "";
    fences.push(`<pre><code${langClass}>${escapeHtml(body)}</code></pre>`);
    return `\u0000FENCE${idx}\u0000`;
  });

  // 2. Escape the remaining text.
  work = escapeHtml(work);

  // 3. Inline code (after escaping so backticks are preserved).
  work = work.replace(/`([^`\n]+)`/g, (_m, inner) => `<code>${inner}</code>`);

  // 4. Links [text](url) — escaped already, so we rebuild the href.
  work = work.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_m, label, url) =>
    `<a href="${safeHref(url)}" rel="noopener noreferrer" target="_blank">${label}</a>`,
  );

  // 5. Bold + italic.
  work = work.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  work = work.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

  // 6. Line-oriented transforms (headings, bullets).
  const lines = work.split("\n");
  const out = [];
  let inList = false;
  for (const ln of lines) {
    const h3 = ln.match(/^###\s+(.*)$/);
    const h2 = ln.match(/^##\s+(.*)$/);
    const h1 = ln.match(/^#\s+(.*)$/);
    const li = ln.match(/^\s*[-*]\s+(.*)$/);
    if (h3) { if (inList) { out.push("</ul>"); inList = false; } out.push(`<h3>${h3[1]}</h3>`); continue; }
    if (h2) { if (inList) { out.push("</ul>"); inList = false; } out.push(`<h2>${h2[1]}</h2>`); continue; }
    if (h1) { if (inList) { out.push("</ul>"); inList = false; } out.push(`<h1>${h1[1]}</h1>`); continue; }
    if (li) {
      if (!inList) { out.push("<ul>"); inList = true; }
      out.push(`<li>${li[1]}</li>`);
      continue;
    }
    if (inList) { out.push("</ul>"); inList = false; }
    out.push(ln);
  }
  if (inList) out.push("</ul>");
  work = out.join("\n");

  // 7. Paragraph-ish line breaks (preserve single newlines as <br>).
  work = work.replace(/\n{2,}/g, "</p><p>");
  work = `<p>${work}</p>`.replace(/<p>(\s*<(?:h1|h2|h3|ul|pre)[^>]*>)/g, "$1");

  // 8. Re-insert fenced code blocks.
  work = work.replace(/\u0000FENCE(\d+)\u0000/g, (_m, i) => fences[Number(i)] || "");

  return work;
}

/**
 * Format a USD number: $0.0042 / $1.23 / — for non-number.
 */
export function formatUsd(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  const digits = abs < 1 ? 4 : 2;
  return `${sign}$${abs.toFixed(digits)}`;
}

// ────────────────────────────────────────────────────────────────────
// DOM mount
// ────────────────────────────────────────────────────────────────────

function ensureStylesheet() {
  if (typeof document === "undefined") return;
  if (document.querySelector(`link[data-view="chat"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = CSS_HREF;
  link.setAttribute("data-view", "chat");
  document.head.appendChild(link);
}

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on") && typeof v === "function") {
        el.addEventListener(k.slice(2), v);
      } else el.setAttribute(k, v);
    }
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    if (typeof c === "string") el.appendChild(document.createTextNode(c));
    else el.appendChild(c);
  }
  return el;
}

async function jsonFetch(url, opts) {
  const res = await spaFetch(url, opts || {});
  if (res.status === 401) throw new Error(AUTH_ERROR);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export default function mount(el, ctx = {}) {
  ensureStylesheet();
  const apiBase = ctx.apiBase || DEFAULT_API_BASE;
  const workspace = ctx.workspace || DEFAULT_WORKSPACE;

  let modelOptions = FALLBACK_MODEL_OPTIONS.slice();
  let defaultModel = FALLBACK_MODEL_OPTIONS[0];

  // State
  const state = {
    conversations: [],
    currentId: null,
    messages: [],
    streaming: false,
    autoScroll: true,
    model: readModel(),
    requestId: null,
    notesUsed: [],
    availableNotes: [],
  };
  let rtUnsub = null;

  el.innerHTML = "";
  const root = h("div", { class: "sb-chat" });
  el.appendChild(root);

  // Layout
  const sidebar = h("aside", { class: "sb-chat-side" });
  const sideHeader = h("div", { class: "sb-chat-side-header" },
    h("span", { class: "sb-chat-title" }, "Conversations"),
    h("button", { class: "sb-btn sb-btn-ghost", onclick: onNew }, "New"),
  );
  const convList = h("ul", { class: "sb-chat-convs" });
  sidebar.appendChild(sideHeader);
  sidebar.appendChild(convList);

  const main = h("section", { class: "sb-chat-main" });
  const messagesEl = h("div", { class: "sb-chat-messages", onscroll: onMessagesScroll });
  const composer = h("form", { class: "sb-chat-composer", onsubmit: onSubmit });
  const modelPicker = h("select", { class: "sb-chat-model", onchange: onModelChange });
  fillModelPicker();
  const textarea = h("textarea", {
    class: "sb-chat-input",
    rows: "2",
    placeholder: "Ask anything. Enter to send, Shift+Enter for a new line.",
    onkeydown: onComposerKey,
  });
  const sendBtn = h("button", { class: "sb-btn sb-btn-primary", type: "submit" }, "Send");
  const composerRow = h("div", { class: "sb-chat-composer-row" }, textarea, sendBtn);
  const notesHint = h("div", { class: "sb-chat-notes-hint", hidden: "hidden" });
  composer.appendChild(modelPicker);
  composer.appendChild(notesHint);
  composer.appendChild(composerRow);
  main.appendChild(messagesEl);
  main.appendChild(composer);

  root.appendChild(sidebar);
  root.appendChild(main);

  const configReady = loadChatConfig();

  // Initial load
  configReady.catch(() => {});
  loadConversations().catch((err) => renderError("Failed to load conversations: " + err.message));
  loadNotesForPrompt("").then((notes) => {
    state.availableNotes = notes.titles;
    updateNotesHint();
    if (state.messages.length === 0) renderMessages();
  }).catch(() => {});
  renderMessages();
  textarea.focus();

  // ── event handlers ─────────────────────────────────────────────

  function onNew() {
    state.currentId = null;
    state.messages = [];
    renderMessages();
    textarea.focus();
    highlightActive();
    subscribeRealtime();
  }

  function onMessagesScroll() {
    const nearBottom =
      messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 40;
    state.autoScroll = nearBottom;
  }

  function onModelChange(e) {
    state.model = e.target.value;
    writeModel(state.model);
  }

  function onComposerKey(e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      composer.requestSubmit();
    }
  }

  async function onSubmit(e) {
    e.preventDefault();
    if (state.streaming) return;
    const text = textarea.value.trim();
    if (!text) return;
    textarea.value = "";
    state.messages.push({ role: "user", content: text });
    const assistant = { role: "assistant", content: "" };
    state.messages.push(assistant);
    renderMessages();
    state.streaming = true;
    sendBtn.disabled = true;
    try {
      await ensureConversation(text);
      await streamCompletion(assistant);
      await saveConversation();
      await loadConversations();
      if (state.currentId) await loadMessages(state.currentId, { quiet: true });
    } catch (err) {
      assistant.content += `\n\n_Error: ${err.message}_`;
      renderMessages();
    } finally {
      state.streaming = false;
      sendBtn.disabled = false;
    }
  }

  function conversationTitle() {
    const first = state.messages.find((m) => m && m.role === "user" && typeof m.content === "string");
    const text = (first?.content || "").trim();
    return text ? text.slice(0, 60) : "Untitled";
  }

  async function ensureConversation(firstUserText) {
    if (state.currentId) return state.currentId;
    try {
      const created = await jsonFetch(`${apiBase}/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: String(firstUserText || "").trim().slice(0, 60) || "Untitled",
          messages: [],
          workspace,
        }),
      });
      if (created && created.id) state.currentId = created.id;
    } catch {
      /* chat still works if persistence is unavailable */
    }
    return state.currentId;
  }

  async function saveConversation() {
    if (!state.currentId) return;
    try {
      await jsonFetch(`${apiBase}/conversations/${encodeURIComponent(state.currentId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: conversationTitle(),
          messages: state.messages.map((m) => ({ role: m.role, content: m.content })),
          workspace,
        }),
      });
    } catch {
      /* keep the in-memory transcript if save fails */
    }
  }

  // ── data fetchers ──────────────────────────────────────────────

  async function loadConversations() {
    const data = await jsonFetch(
      `${apiBase}/conversations?workspace=${encodeURIComponent(workspace)}`,
    );
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    state.conversations = items
      .map((c) => ({
        id: c.id,
        title: c.title || "Untitled",
        updatedAt: c.updatedAt || c.createdAt || 0,
      }))
      .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
    renderConvList();
  }

  async function loadMessages(id, { quiet } = {}) {
    try {
      // Try dedicated /messages endpoint first, fall back to conversation payload.
      let msgs = null;
      try {
        const data = await jsonFetch(
          `${apiBase}/conversations/${encodeURIComponent(id)}/messages?workspace=${encodeURIComponent(workspace)}`,
        );
        msgs = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : null;
      } catch {
        // fall through
      }
      if (!msgs) {
        const conv = await jsonFetch(
          `${apiBase}/conversations/${encodeURIComponent(id)}?workspace=${encodeURIComponent(workspace)}`,
        );
        msgs = Array.isArray(conv?.messages) ? conv.messages : [];
      }
      state.currentId = id;
      state.messages = msgs.map((m) => ({
        role: m.role || "assistant",
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? ""),
      }));
      renderMessages();
      highlightActive();
      subscribeRealtime();
    } catch (err) {
      if (!quiet) renderError("Failed to load messages: " + err.message);
    }
  }

  async function streamCompletion(assistantMsg) {
    await configReady;
    const requestId =
      (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function")
        ? globalThis.crypto.randomUUID()
        : `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    state.requestId = requestId;
    const history = state.messages
      .filter((m) => m !== assistantMsg)
      .map((m) => ({ role: m.role, content: m.content }));
    const lastUser = [...history].reverse().find((m) => m.role === "user");
    const notes = await loadNotesForPrompt(typeof lastUser?.content === "string" ? lastUser.content : "");
    state.notesUsed = notes.titles;
    const body = {
      messages: notes.block
        ? [{
            role: "system",
            content: "Answer using the documents below when they help. When you use a document, cite its title in square brackets, for example [Team notes].\n\nDocuments:\n" + notes.block,
          }, ...history]
        : history,
      model: state.model,
      stream: true,
      workspace,
      conversationId: state.currentId || undefined,
      requestId,
    };
    const startedAt = (globalThis.performance?.now?.() ?? Date.now());
    let usage = null;
    let observedModel = state.model;
    let observedCost = null;
    const finalize = () => {
      const latencyMs = (globalThis.performance?.now?.() ?? Date.now()) - startedAt;
      pushChatSignalsToInspector({
        cost: typeof observedCost === "number" ? observedCost : undefined,
        latencyMs,
        model: observedModel,
        tokens: usage
          ? { prompt: usage.prompt_tokens, completion: usage.completion_tokens }
          : undefined,
      });
    };
    const res = await spaFetch("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      throw new Error(AUTH_ERROR);
    }
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          const parsed = parseSseLine(line);
          if (!parsed) continue;
          if (parsed.type === "done") return;
          if (parsed.type === "data" && parsed.data) {
            const data = parsed.data;
            if (data && typeof data === "object") {
              const u = data.usage || data.choices?.[0]?.usage;
              if (u && (u.prompt_tokens != null || u.completion_tokens != null)) usage = u;
              if (typeof data.model === "string") observedModel = data.model;
              const c = Number(data.costUsd ?? data.usage?.costUsd);
              if (Number.isFinite(c)) observedCost = c;
            }
            const delta = extractDelta(data);
            if (delta) {
              assistantMsg.content += delta;
              renderMessages({ appendOnly: true });
            }
          }
        }
      }
    } finally {
      finalize();
    }
  }

  async function loadNotesForPrompt(query) {
    const titles = [];
    const parts = [];
    try {
      const data = await jsonFetch(`${apiBase}/context?workspace=${encodeURIComponent(workspace)}`);
      const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
      for (const doc of items) {
        const title = String(doc?.title || "Untitled").trim() || "Untitled";
        const content = String(doc?.content || "").trim();
        if (!content) continue;
        titles.push(title);
        parts.push(`Title: ${title}\n${content}`);
      }
    } catch { /* chat still works without notes */ }
    if (query && String(query).trim()) {
      try {
        const params = new URLSearchParams({ q: String(query).trim(), workspace });
        const res = await spaFetch(`/api/knowledge/search?${params}`);
        const data = res.ok ? await res.json() : null;
        const snippets = [];
        const seen = new Set();
        for (const s of Array.isArray(data?.snippets) ? data.snippets : []) {
          const key = `${String(s?.title || "").trim().toLowerCase()}\n${String(s?.snippet || "")}`;
          if (seen.has(key)) continue;
          seen.add(key);
          snippets.push(s);
        }
        if (snippets.length) {
          const snippetBlock = snippets.slice(0, 5).map((s) => (s.title ? `[${s.title}] ` : "") + (s.snippet || "")).join("\n\n");
          if (snippetBlock.trim()) parts.unshift("Relevant notes:\n\n" + snippetBlock);
          for (const s of snippets) {
            if (s?.title && !titles.includes(s.title)) titles.push(s.title);
          }
        }
      } catch { /* keyword snippets are optional */ }
    }
    return { titles, block: parts.join("\n\n") };
  }

  function extractDelta(payload) {
    try {
      if (typeof payload === "string") return payload;
      const c = payload.choices && payload.choices[0];
      if (c?.delta?.content) return c.delta.content;
      if (typeof c?.text === "string") return c.text;
      if (typeof payload.content === "string") return payload.content;
      if (typeof payload.delta === "string") return payload.delta;
    } catch { /* noop */ }
    return "";
  }

  // ── realtime overlay (optional) ────────────────────────────────

  function subscribeRealtime() {
    if (rtUnsub) { try { rtUnsub(); } catch { /* noop */ } rtUnsub = null; }
    if (!state.currentId) return;
    const RTC = globalThis.RealtimeClient || (globalThis.SiskelbotShell && globalThis.SiskelbotShell.realtime);
    if (!RTC) return;
    let client = RTC;
    // If RealtimeClient is a class, we assume the shell exposes a shared instance elsewhere.
    if (typeof RTC === "function") return; // don't instantiate our own socket.
    try {
      const channel = `chat:${state.currentId}`;
      client.subscribe(channel, (ev) => {
        const p = ev && ev.payload;
        if (!p) return;
        if (p.requestId && p.requestId === state.requestId) return; // our own stream
        // Append foreign deltas to a transient assistant bubble.
        const last = state.messages[state.messages.length - 1];
        if (last && last.role === "assistant" && !last.content.endsWith("▍")) {
          last.content += p.delta || "";
        } else {
          state.messages.push({ role: "assistant", content: p.delta || "" });
        }
        renderMessages({ appendOnly: true });
      });
      rtUnsub = () => client.unsubscribe(`chat:${state.currentId}`);
    } catch { /* noop */ }
  }

  // ── rendering ──────────────────────────────────────────────────

  function renderConvList() {
    convList.innerHTML = "";
    if (state.conversations.length === 0) {
      convList.appendChild(h("li", { class: "sb-chat-empty" }, "No conversations yet."));
      return;
    }
    for (const c of state.conversations) {
      const li = h("li",
        {
          class: "sb-chat-conv" + (c.id === state.currentId ? " is-active" : ""),
          onclick: () => loadMessages(c.id),
        },
        h("div", { class: "sb-chat-conv-title" }, c.title),
        h("div", { class: "sb-chat-conv-ts" }, formatTs(c.updatedAt)),
      );
      convList.appendChild(li);
    }
  }

  function highlightActive() {
    for (const li of convList.querySelectorAll(".sb-chat-conv")) {
      li.classList.toggle("is-active", li._convId === state.currentId);
    }
    renderConvList();
  }

  function updateNotesHint() {
    const titles = (state.notesUsed && state.notesUsed.length) ? state.notesUsed : state.availableNotes;
    if (!titles || !titles.length) {
      notesHint.hidden = true;
      notesHint.textContent = "";
      return;
    }
    notesHint.hidden = false;
    notesHint.textContent = "Using documents: " + titles.slice(0, 4).join(", ");
  }

  function renderMessages() {
    updateNotesHint();
    messagesEl.innerHTML = "";
    if (state.messages.length === 0) {
      const noteCount = Array.isArray(state.availableNotes) ? state.availableNotes.length : 0;
      const emptyCopy = noteCount === 1
        ? "1 document is ready. Ask a question about it."
        : noteCount > 1
          ? noteCount + " documents are ready. Ask a question about them."
          : "Type a question below. Add a document if you want answers that cite your notes.";
      const empty = h("div", { class: "sb-chat-empty" },
        h("h2", { class: "sb-chat-empty-title" }, "Ask SiskelBot"),
        h("p", { class: "sb-chat-empty-copy" }, emptyCopy),
      );
      const starters = h("div", { class: "sb-chat-starters" });
      for (const prompt of STARTER_PROMPTS) {
        starters.appendChild(h("button", {
          class: "sb-chat-starter",
          type: "button",
          onclick: () => {
            textarea.value = prompt;
            composer.requestSubmit();
          },
        }, prompt));
      }
      empty.appendChild(starters);
      empty.appendChild(h("button", {
        class: "sb-chat-starter sb-chat-add-doc",
        type: "button",
        onclick: () => {
          const nav = globalThis.SiskelbotShell?.router;
          if (nav && typeof nav.navigate === "function") nav.navigate("/knowledge");
          else location.assign("/app/knowledge");
        },
      }, "Add a document"));
      messagesEl.appendChild(empty);
      return;
    }
    for (const m of state.messages) {
      const bubble = h("div", { class: `sb-chat-msg sb-chat-msg-${m.role}` });
      const body = h("div", { class: "sb-chat-msg-body" });
      body.innerHTML = renderMarkdown(m.content || "");
      bubble.appendChild(h("div", { class: "sb-chat-msg-role" }, m.role));
      bubble.appendChild(body);
      if (m.role === "assistant" && m.content) {
        bubble.appendChild(h("button", {
          class: "sb-btn sb-btn-ghost sb-chat-copy",
          type: "button",
          onclick: async (ev) => {
            try {
              await navigator.clipboard.writeText(m.content);
              ev.currentTarget.textContent = "Copied";
              setTimeout(() => { ev.currentTarget.textContent = "Copy"; }, 1200);
            } catch { /* clipboard may be blocked */ }
          },
        }, "Copy"));
      }
      messagesEl.appendChild(bubble);
    }
    if (state.autoScroll) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function renderError(msg) {
    messagesEl.appendChild(h("div", { class: "sb-chat-error" }, msg));
  }

  function formatTs(v) {
    if (!v) return "";
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleString();
  }

  function readStoredModel() {
    try {
      const v = globalThis.localStorage?.getItem(MODEL_STORAGE_KEY);
      return typeof v === "string" ? v.trim() : "";
    } catch {
      return "";
    }
  }

  function readModel() {
    const stored = readStoredModel();
    if (stored && modelOptions.includes(stored)) return stored;
    if (defaultModel && modelOptions.includes(defaultModel)) return defaultModel;
    return modelOptions[0] || FALLBACK_MODEL_OPTIONS[0];
  }

  function writeModel(v) {
    try { globalThis.localStorage?.setItem(MODEL_STORAGE_KEY, v); } catch { /* noop */ }
  }

  function fillModelPicker() {
    modelPicker.innerHTML = "";
    for (const m of modelOptions) {
      modelPicker.appendChild(h("option", { value: m, selected: m === state.model ? "selected" : null }, m));
    }
    modelPicker.value = state.model;
  }

  function applyConfigModels(cfg) {
    const presets = normalizeModelList(cfg?.modelPresets);
    if (presets.length) modelOptions = presets;
    const placeholder = typeof cfg?.modelPlaceholder === "string" ? cfg.modelPlaceholder.trim() : "";
    if (placeholder) {
      defaultModel = placeholder;
      if (!modelOptions.includes(placeholder)) modelOptions = [placeholder, ...modelOptions];
    } else {
      defaultModel = modelOptions[0] || FALLBACK_MODEL_OPTIONS[0];
    }
    state.model = readModel();
    fillModelPicker();
  }

  async function loadChatConfig() {
    try {
      const res = await fetch("/config", { credentials: "same-origin", headers: { accept: "application/json" } });
      if (!res.ok) return;
      const cfg = await res.json().catch(() => null);
      if (cfg) applyConfigModels(cfg);
    } catch { /* keep fallback models */ }
  }

  // Return a teardown for shells that support it.
  return () => {
    if (rtUnsub) { try { rtUnsub(); } catch { /* noop */ } rtUnsub = null; }
    try { globalThis.SiskelbotShell?.inspector?.clear(); } catch { /* noop */ }
  };
}
