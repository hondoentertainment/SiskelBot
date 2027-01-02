import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";

const run = promisify(execFile);
const tracingUrl = new URL("../lib/tracing.js", import.meta.url).href;
const spansUrl = new URL("../lib/tracing-spans.js", import.meta.url).href;
const explorerUrl = new URL("../lib/trace-explorer.js", import.meta.url).href;

// The SDK registers global providers, so each scenario runs in its own process.
const script = `
  const { initTracing } = await import(${JSON.stringify(tracingUrl)});
  const { withSpan } = await import(${JSON.stringify(spansUrl)});
  const { globalTraceExplorer } = await import(${JSON.stringify(explorerUrl)});
  const { trace } = await import("@opentelemetry/api");
  await initTracing();
  let traceId;
  let recording;
  await withSpan("test.parent", {}, async (span) => {
    traceId = span.spanContext().traceId;
    recording = span.isRecording();
    await withSpan("test.child", {}, async () => {});
  });
  await trace.getTracerProvider().getDelegate?.().forceFlush?.();
  console.log("RESULT " + JSON.stringify({ recording, spans: globalTraceExplorer.getTrace(traceId) }));
  process.exit(0);
`;

async function runTracing(env) {
  const received = [];
  const collector = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received.push({ url: req.url, body: Buffer.concat(chunks).toString() });
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
  });
  await new Promise((resolve) => collector.listen(0, "127.0.0.1", resolve));
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("OTEL_") && !k.startsWith("TRACE_EXPLORER"))
  );
  try {
    const { stdout, stderr } = await run(process.execPath, ["--input-type=module", "-e", script], {
      cwd: new URL("..", import.meta.url),
      timeout: 20000,
      env: {
        ...cleanEnv,
        OTEL_ENABLED: "1",
        OTEL_SERVICE_NAME: "test-service",
        OTEL_METRICS_EXPORTER: "none",
        OTEL_LOGS_EXPORTER: "none",
        OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collector.address().port}/v1/traces`,
        ...env,
      },
    });
    assert.doesNotMatch(stderr, /\[otel\]/);
    assert.match(stdout, /\[otel\] Tracing enabled.*\(3 instrumentations\)/);
    const line = stdout.split("\n").find((l) => l.startsWith("RESULT "));
    return { ...JSON.parse(line.slice(7)), received };
  } finally {
    collector.closeAllConnections();
    await new Promise((resolve) => collector.close(resolve));
  }
}

test("initTracing exports spans over OTLP with the configured service name", async () => {
  const { recording, received } = await runTracing({});
  assert.equal(recording, true);
  const exported = received.find((r) => r.url === "/v1/traces");
  assert.ok(exported, "collector should receive traces");
  assert.match(exported.body, /test-service/);
  assert.match(exported.body, /test\.parent/);
});

test("initTracing feeds the trace explorer and honors the sampler", async () => {
  const { spans } = await runTracing({ TRACE_EXPLORER: "1", OTEL_TRACES_SAMPLER: "always_on" });
  const parent = spans.find((s) => s.name === "test.parent");
  const child = spans.find((s) => s.name === "test.child");
  assert.equal(parent.service, "test-service");
  assert.equal(child.parentSpanId, parent.spanId);

  const off = await runTracing({ OTEL_TRACES_SAMPLER: "always_off" });
  assert.equal(off.recording, false);
});
