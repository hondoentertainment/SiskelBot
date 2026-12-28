/**
 * Turns the chat route's server-sent events into one OpenAI-style JSON completion,
 * for callers that send `stream: false`.
 */
import { randomUUID } from "node:crypto";

function mergeToolCalls(target, deltas) {
  for (const delta of deltas) {
    const index = delta.index ?? target.length;
    const call = (target[index] ||= { id: "", type: "function", function: { name: "", arguments: "" } });
    if (delta.id) call.id = delta.id;
    if (delta.function?.name) call.function.name += delta.function.name;
    if (delta.function?.arguments) call.function.arguments += delta.function.arguments;
  }
}

/**
 * Patch a response so streamed chunks are collected and sent as JSON on end().
 * Responses that never start a stream, such as errors, pass through unchanged.
 * An error event inside the stream becomes a 502.
 * @param {import("http").ServerResponse} res
 * @param {string} model
 */
export function collectCompletion(res, model) {
  const end = res.end.bind(res);
  const decoder = new TextDecoder();
  const toolCalls = [];
  let buffer = "";
  let content = "";
  let finishReason = "stop";
  let usage = null;
  let id = null;
  let streamError = null;

  const readLine = (line) => {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let event;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event?.error && (!event.type || event.type === "error")) {
      streamError ||= event.error.message || (typeof event.error === "string" ? event.error : "The backend failed while answering");
      return;
    }
    const choice = event.choices?.[0];
    id ||= event.id;
    if (event.usage) usage = event.usage;
    if (typeof choice?.delta?.content === "string") content += choice.delta.content;
    if (Array.isArray(choice?.delta?.tool_calls)) mergeToolCalls(toolCalls, choice.delta.tool_calls);
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  };

  res.flushHeaders = () => {};
  res.write = (chunk) => {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop();
    lines.forEach(readLine);
    return true;
  };
  res.end = (...args) => {
    const streamed = String(res.getHeader("Content-Type") || "").startsWith("text/event-stream");
    if (!streamed) return end(...args);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    if (args.length > 0) return end(...args);
    readLine(buffer);
    if (streamError) {
      res.statusCode = 502;
      return end(JSON.stringify({ error: String(streamError).slice(0, 500), code: "BACKEND_ERROR" }));
    }
    const calls = toolCalls.filter(Boolean);
    return end(
      JSON.stringify({
        id: id || `chatcmpl-${randomUUID()}`,
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: content || (calls.length ? null : ""),
              ...(calls.length ? { tool_calls: calls } : {}),
            },
            finish_reason: finishReason,
          },
        ],
        ...(usage ? { usage } : {}),
      }),
    );
  };
}
