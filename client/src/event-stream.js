/**
 * EventSource cannot send headers, so when an API key is saved the stream is
 * read with fetch instead. Same surface as the parts of EventSource we use.
 */
const RETRY_MS = 3000;

export function openEventStream(url) {
  const headers = globalThis.SiskelApiKey?.headersFor?.(url) || {};
  if (Object.keys(headers).length === 0) return new EventSource(url, { withCredentials: true });
  return new FetchEventStream(url, headers);
}

export class FetchEventStream extends EventTarget {
  constructor(url, headers, { retryMs = RETRY_MS } = {}) {
    super();
    this.url = url;
    this.headers = headers;
    this.retryMs = retryMs;
    this.lastEventId = "";
    this.onopen = null;
    this.onerror = null;
    this.closed = false;
    this.abort = new AbortController();
    this.timer = null;
    this.run();
  }

  async run() {
    let retry = true;
    try {
      const headers = { accept: "text/event-stream", ...this.headers };
      if (this.lastEventId) headers["last-event-id"] = this.lastEventId;
      const res = await fetch(this.url, { headers, credentials: "include", signal: this.abort.signal });
      if (!res.ok || !res.body) {
        retry = false;
        throw new Error(`stream returned ${res.status}`);
      }
      this.onopen?.();
      await this.read(res.body.getReader());
    } catch { /* reported below */ }
    if (this.closed) return;
    this.onerror?.();
    if (retry) this.timer = setTimeout(() => this.run(), this.retryMs);
  }

  async read(reader) {
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done || this.closed) return;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop();
      for (const frame of frames) this.emit(frame);
    }
  }

  emit(frame) {
    let type = "message";
    const data = [];
    for (const line of frame.split(/\r?\n/)) {
      const match = /^(event|data|id):[ ]?(.*)$/.exec(line);
      if (!match) continue;
      if (match[1] === "event") type = match[2];
      else if (match[1] === "id") this.lastEventId = match[2];
      else data.push(match[2]);
    }
    if (data.length) this.dispatchEvent(new MessageEvent(type, { data: data.join("\n"), lastEventId: this.lastEventId }));
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.abort.abort();
  }
}
