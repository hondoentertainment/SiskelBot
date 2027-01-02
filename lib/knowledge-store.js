/**
 * Personal Knowledge System store (Phase 5).
 * Phase 28: Optional embeddings for semantic search; keyword/substring search remains default.
 * Phase 68: Durable store via json-path-store (Postgres / SQLite / file).
 */
import { join } from "path";
import { randomUUID } from "crypto";
import { embed as embedText } from "./embeddings.js";
import { chunkPlainText } from "./knowledge-chunking.js";
import { parseDocument } from "./knowledge-parsers.js";
import { getWorkspaceChunkingConfig, chunkingConfigToCharParams } from "./knowledge-chunking-config.js";
import { readJsonPath, writeJsonPath } from "./json-path-store.js";
import { getWorkspaceKnowledgeGraph, persistWorkspaceKnowledgeGraph } from "./knowledge-graph-store.js";
import { extractEntities, extractRelations } from "./entity-extractor.js";
import { saveDocumentVersion } from "./document-versioning.js";
import { cachedKnowledgeSearch } from "./query-cache.js";
import { rankPassages } from "./passage-ranking.js";
import {
  recordRagPrecision,
  recordRagMrr,
  recordRagRetrievalDuration,
  recordRagChunksRetrieved,
} from "./metrics.js";

const DEFAULT_MAX_DOC_BYTES = 1 * 1024 * 1024; // 1MB
const DEFAULT_DATA_DIR = join(process.cwd(), "data", "knowledge");
const RAG_RELEVANCE_THRESHOLD = Number(process.env.RAG_RELEVANCE_THRESHOLD) || 0.7;
const WORKSPACE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,49}$/;
const SNIPPET_LENGTH = 300;
const MAX_SNIPPETS = 10;
const DEFAULT_SEMANTIC_TOP_K = 5;
const SEARCH_CACHE_TTL_MS = Math.min(
  600_000,
  Math.max(5_000, Number(process.env.KNOWLEDGE_SEARCH_CACHE_TTL_MS) || 30_000),
);
const SEARCH_CACHE_MAX = Math.min(500, Math.max(20, Number(process.env.KNOWLEDGE_SEARCH_CACHE_MAX) || 200));

/** @type {Map<string, { at: number, value: unknown }>} */
const searchResultCache = new Map();

function searchCacheSet(key, value) {
  searchResultCache.set(key, { at: Date.now(), value });
  while (searchResultCache.size > SEARCH_CACHE_MAX) {
    const first = searchResultCache.keys().next().value;
    if (first === undefined) break;
    searchResultCache.delete(first);
  }
}

/**
 * Invalidate cached keyword/semantic search results (call after index changes).
 * Clears both the in-process LRU and the distributed query cache.
 * @param {string} [workspace] - If set, only keys for that workspace; otherwise clear all.
 */
export function clearKnowledgeSearchCache(workspace) {
  if (workspace == null || workspace === "") {
    searchResultCache.clear();
    // Phase 35.1: also invalidate the distributed query cache.
    cachedKnowledgeSearch.invalidate("*").catch(() => {});
    return;
  }
  const w = String(workspace);
  const pKw = `kw\t${w}\t`;
  const pSem = `sem\t${w}\t`;
  for (const k of [...searchResultCache.keys()]) {
    if (k.startsWith(pKw) || k.startsWith(pSem)) searchResultCache.delete(k);
  }
  // Phase 35.1: query-cache keys are hashes so we can't pattern-match
  // by workspace. Clear the whole distributed cache on any workspace change
  // since false invalidations are cheaper than stale hits.
  cachedKnowledgeSearch.invalidate("*").catch(() => {});
}

function getDataPath(dataDir, workspace) {
  const safe = String(workspace).replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 50) || "default";
  return join(dataDir, `${safe}.json`);
}

// function loadIndex(dataPath) {
//   try {
//     const data = readJsonPathSync(dataPath, { docs: [] });
//     return Array.isArray(data.docs) ? data.docs : [];
//   } catch (e) {
//     console.warn("Knowledge store: failed to load index", e.message);
//   }
//   return [];
// }

async function loadIndexAsync(dataPath) {
  try {
    const data = await readJsonPath(dataPath, { docs: [] });
    return Array.isArray(data.docs) ? data.docs : [];
  } catch (e) {
    console.warn("Knowledge store: failed to load index", e.message);
  }
  return [];
}

// function saveIndex(dataPath, docs) {
//   writeJsonPathSync(dataPath, { docs, _updated: new Date().toISOString() });
// }

async function saveIndexAsync(dataPath, docs) {
  await writeJsonPath(dataPath, { docs, _updated: new Date().toISOString() });
}

/**
 * Add a document to the knowledge index.
 * @param {Object} opts
 * @param {string} opts.text - Document text content
 * @param {string} [opts.workspace='default'] - Workspace/conversation id
 * @param {string} [opts.title] - Optional title
 * @param {number[]} [opts.embedding] - Optional embedding vector (Phase 28: for semantic search)
 * @param {string} [opts.dataDir] - Override data directory
 * @param {number} [opts.maxBytes] - Max bytes per doc (default 1MB)
 * @param {boolean} [opts.versioned] - If true, save a version before overwriting an existing doc
 * @param {string} [opts.replaceDocId] - Explicit doc ID to replace (triggers versioning if versioned=true)
 * @returns {{ id: string, workspace: string, title?: string, createdAt: string } | { error: string, code: string, hint: string }}
 */
export async function indexDocument(opts) {
  const {
    text,
    workspace = "default",
    title,
    embedding,
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
    maxBytes = Number(process.env.KNOWLEDGE_MAX_DOC_BYTES) || DEFAULT_MAX_DOC_BYTES,
    versioned = false,
    replaceDocId,
    replaceByTitle = false,
  } = opts || {};

  if (typeof text !== "string") {
    return { error: "text is required", code: "INVALID_INPUT", hint: "Send { text: string } in the request body." };
  }

  const content = text.trim();
  if (!content) {
    return { error: "text cannot be empty", code: "INVALID_INPUT", hint: "Provide non-empty document text." };
  }

  const textBytes = Buffer.byteLength(content, "utf8");
  if (textBytes > maxBytes) {
    return {
      error: `Document exceeds max size (${maxBytes} bytes)`,
      code: "DOC_TOO_LARGE",
      hint: `Reduce document size. Max ${Math.round(maxBytes / 1024)}KB per document.`,
    };
  }

  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars (e.g. default, my-workspace).",
    };
  }

  const dataPath = getDataPath(dataDir, workspace);
  const docs = await loadIndexAsync(dataPath);
  const incomingTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 200) : undefined;

  // Phase 27: Save a version before overwriting if versioned=true
  if (versioned) {
    const targetDocId = replaceDocId || null;

    // Find existing doc to version: by explicit ID, or by matching title
    let existingDoc = null;
    if (targetDocId) {
      existingDoc = docs.find((d) => d.id === targetDocId);
    } else if (incomingTitle) {
      existingDoc = docs.find((d) => d.title === incomingTitle);
    }

    if (existingDoc) {
      try {
        await saveDocumentVersion(existingDoc.id, existingDoc.content, {
          title: existingDoc.title,
          workspace,
        }, { workspace, dataDir });
      } catch (err) {
        console.warn("Document versioning failed (non-fatal):", err.message);
      }
    }
  }

  if ((replaceByTitle || versioned) && incomingTitle) {
    for (let i = docs.length - 1; i >= 0; i--) {
      if (docs[i]?.title === incomingTitle) docs.splice(i, 1);
    }
  } else if (versioned && replaceDocId) {
    const idx = docs.findIndex((d) => d.id === replaceDocId);
    if (idx >= 0) docs.splice(idx, 1);
  }

  const maxChunks = Math.min(200, Math.max(1, Number(process.env.KNOWLEDGE_MAX_CHUNKS_PER_DOC) || 50));
  const chunkMax = opts._chunkMaxChars || Number(process.env.KNOWLEDGE_CHUNK_MAX_CHARS) || 4000;
  const chunkOverlap = opts._chunkOverlap || Number(process.env.KNOWLEDGE_CHUNK_OVERLAP) || 200;
  const useChunking = process.env.KNOWLEDGE_CHUNKING === "1";
  const pieces = useChunking ? chunkPlainText(content, chunkMax, chunkOverlap).slice(0, maxChunks) : [content];

  const baseTitle = typeof title === "string" && title.trim() ? title.trim().slice(0, 200) : undefined;
  const ids = [];
  const now = new Date().toISOString();

  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    const id = randomUUID();
    const doc = {
      id,
      workspace,
      title:
        pieces.length > 1
          ? `${baseTitle || "Document"} (part ${i + 1}/${pieces.length})`.slice(0, 200)
          : baseTitle,
      content: piece,
      createdAt: now,
      ...(useChunking && pieces.length > 1 ? { chunkIndex: i, chunkOf: pieces.length } : {}),
    };
    if (pieces.length === 1 && Array.isArray(embedding) && embedding.length > 0) {
      doc.embedding = embedding;
    } else if (useChunking && process.env.OPENAI_API_KEY && piece.length > 0) {
      const emb = await embedText(piece.slice(0, 8000));
      if (emb) doc.embedding = emb;
    } else if (pieces.length === 1 && process.env.KNOWLEDGE_AUTO_EMBED === "1" && process.env.OPENAI_API_KEY && piece.length > 0) {
      const emb = await embedText(piece.slice(0, 8000));
      if (emb) doc.embedding = emb;
    }
    docs.push(doc);
    ids.push(id);
  }
  await saveIndexAsync(dataPath, docs);
  clearKnowledgeSearchCache(workspace);

  // Extract entities/relations and add to knowledge graph
  try {
    const graph = await getWorkspaceKnowledgeGraph(workspace, dataDir);
    for (let i = 0; i < pieces.length; i++) {
      const docId = ids[i];
      const entities = extractEntities(pieces[i], docId);
      const entityIdMap = new Map();
      for (const ent of entities) {
        const existing = graph.findEntities({ name: ent.name, type: ent.type });
        if (existing.length > 0) {
          entityIdMap.set(ent.name, existing[0].id);
        } else {
          const result = graph.addEntity({
            name: ent.name,
            type: ent.type,
            properties: { confidence: ent.confidence },
            sourceDocId: docId,
          });
          if (result.ok) entityIdMap.set(ent.name, result.id);
        }
      }
      const rels = extractRelations(pieces[i], entities);
      for (const rel of rels) {
        const fromId = entityIdMap.get(rel.from);
        const toId = entityIdMap.get(rel.to);
        if (fromId && toId) {
          graph.addRelation({ from: fromId, to: toId, type: rel.type, properties: { evidence: rel.evidence }, sourceDocId: docId });
        }
      }
    }
    await persistWorkspaceKnowledgeGraph(workspace, graph, dataDir);
  } catch (err) {
    console.warn("Knowledge graph extraction failed (non-fatal):", err.message);
  }

  if (ids.length === 1) {
    const d = docs[docs.length - 1];
    return { id: ids[0], workspace, title: d.title, createdAt: d.createdAt };
  }
  return {
    ids,
    chunkCount: ids.length,
    workspace,
    title: baseTitle,
    createdAt: now,
  };
}

/**
 * Index a document from a raw buffer (binary format support).
 * Parses the buffer using knowledge-parsers, then indexes the extracted text.
 * @param {Object} opts
 * @param {Buffer} opts.buffer - Document binary content
 * @param {string} opts.mimeType - MIME type of the document
 * @param {string} [opts.filename] - Original filename
 * @param {string} [opts.workspace='default']
 * @param {string} [opts.title]
 * @param {boolean} [opts.computeEmbedding=false]
 * @param {string} [opts.dataDir]
 * @returns {Promise<object>}
 */
export async function indexDocumentFromBuffer(opts) {
  const {
    buffer,
    mimeType,
    filename,
    workspace = "default",
    title,
    computeEmbedding = false,
    dataDir,
  } = opts || {};

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { error: "buffer is required", code: "INVALID_INPUT", hint: "Upload a file." };
  }

  let parsed;
  try {
    parsed = await parseDocument(buffer, mimeType, filename);
  } catch (err) {
    if (err.code === "UNSUPPORTED_FORMAT") {
      return { error: err.message, code: "UNSUPPORTED_FORMAT", hint: "Supported: DOCX, XLSX, HTML, Markdown, CSV, plain text." };
    }
    return { error: `Document parsing failed: ${err.message}`, code: "PARSE_ERROR", hint: "Check the file format." };
  }

  if (!parsed.text || !parsed.text.trim()) {
    return { error: "No text extracted from document", code: "EMPTY_DOCUMENT", hint: "The uploaded file contained no extractable text." };
  }

  // Use workspace chunking config if chunking is enabled
  const useChunking = process.env.KNOWLEDGE_CHUNKING === "1";
  let chunkOpts = {};
  if (useChunking) {
    const config = await getWorkspaceChunkingConfig(workspace, dataDir);
    const { maxChars, overlap } = chunkingConfigToCharParams(config);
    chunkOpts = { chunkMaxChars: maxChars, chunkOverlap: overlap };
  }

  // Derive title from metadata if not provided
  const resolvedTitle = title || parsed.metadata?.title || filename || undefined;

  let embedding;
  if (computeEmbedding && process.env.OPENAI_API_KEY) {
    const { embed } = await import("./embeddings.js");
    embedding = await embed(parsed.text.trim().slice(0, 8000));
  }

  return indexDocument({
    text: parsed.text,
    workspace,
    title: resolvedTitle,
    embedding: embedding || undefined,
    dataDir,
    ...(chunkOpts.chunkMaxChars ? { _chunkMaxChars: chunkOpts.chunkMaxChars, _chunkOverlap: chunkOpts.chunkOverlap } : {}),
  });
}

/**
 * Phase 72: Recompute embeddings for all docs in a workspace (incremental semantic refresh).
 */
export async function reindexKnowledgeEmbeddingsInWorkspace(workspace, dataDir) {
  if (!WORKSPACE_PATTERN.test(workspace)) {
    return { error: "Invalid workspace", code: "INVALID_INPUT" };
  }
  const dataPath = getDataPath(dataDir || process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR, workspace);
  const docs = await loadIndexAsync(dataPath);
  let updated = 0;
  for (const doc of docs) {
    const c = doc.content || "";
    if (!c.trim()) continue;
    const emb = await embedText(c.slice(0, 8000));
    if (emb) {
      doc.embedding = emb;
      updated++;
    }
  }
  await saveIndexAsync(dataPath, docs);
  clearKnowledgeSearchCache(workspace);
  return { ok: true, workspace, documents: docs.length, embeddingsUpdated: updated };
}

/**
 * Search documents by phrase, then by the words in the query (BM25 over passages).
 * @param {Object} opts
 * @param {string} opts.query - Search query, either keywords or a plain question
 * @param {string} [opts.workspace='default'] - Workspace to search
 * @param {number} [opts.snippetLength=300] - Max characters per snippet (100-2000)
 * @param {number} [opts.perDoc=1] - Max snippets from one document (1-5)
 * @param {string} [opts.dataDir] - Override data directory
 * @returns {{ snippets: Array<{ id: string, title?: string, snippet: string, score?: number }> } | { error: string, code: string, hint: string }}
 */
export async function search(opts) {
  const {
    query,
    workspace = "default",
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
  } = opts || {};
  const snippetLength = Math.min(2000, Math.max(100, Number(opts?.snippetLength) || SNIPPET_LENGTH));
  const perDoc = Math.min(5, Math.max(1, Math.floor(Number(opts?.perDoc) || 1)));

  if (typeof query !== "string") {
    return { error: "query is required", code: "INVALID_INPUT", hint: "Use ?q=your+search+term" };
  }

  const q = query.trim();
  if (!q) {
    return { snippets: [], query: q };
  }

  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars.",
    };
  }

  const cacheKey = `kw\t${workspace}\t${q}\t${snippetLength}\t${perDoc}\t${dataDir}`;
  const hit = searchResultCache.get(cacheKey);
  if (hit && Date.now() - hit.at < SEARCH_CACHE_TTL_MS) {
    return hit.value;
  }

  // Phase 35.1: distributed query cache wrapping (Redis-backed when available).
  const out = await cachedKnowledgeSearch.wrap(
    { kind: "kw", workspace, q, snippetLength, perDoc, dataDir },
    async () => {
      const dataPath = getDataPath(dataDir, workspace);
      const docs = await loadIndexAsync(dataPath);
      const qLower = q.toLowerCase();
      const ranked = rankPassages(docs, q, { passageChars: snippetLength, perDoc, limit: MAX_SNIPPETS });
      if (perDoc > 1 && ranked.length > 0) return { snippets: ranked, query: q };

      const snippets = [];

      for (const doc of docs) {
        const content = doc.content || "";
        const idx = content.toLowerCase().indexOf(qLower);
        if (idx === -1) continue;

        // Extract snippet around match
        const start = Math.max(0, idx - Math.floor(snippetLength / 2));
        const end = Math.min(content.length, start + snippetLength);
        let snippet = content.slice(start, end);
        if (start > 0) snippet = "\u2026" + snippet;
        if (end < content.length) snippet = snippet + "\u2026";

        const titleKey = String(doc.title || "").trim().toLowerCase();
        const snippetKey = `${titleKey}\n${snippet}`;
        if (snippets.some((s) => `${String(s.title || "").trim().toLowerCase()}\n${s.snippet}` === snippetKey)) {
          continue;
        }

        snippets.push({
          id: doc.id,
          title: doc.title,
          snippet,
          score: 1,
        });

        if (snippets.length >= MAX_SNIPPETS) break;
      }

      const exactIds = new Set(snippets.map((s) => s.id));
      for (const r of ranked) {
        if (snippets.length >= MAX_SNIPPETS) break;
        if (!exactIds.has(r.id)) snippets.push(r);
      }

      return { snippets, query: q };
    },
    SEARCH_CACHE_TTL_MS,
  );

  searchCacheSet(cacheKey, out);
  return out;
}

/** Cosine similarity between two vectors (higher = more similar). */
function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Semantic search: embed query, find nearest docs by embedding distance.
 * Only searches docs that have stored embeddings. Returns same snippet shape as keyword search.
 * @param {Object} opts
 * @param {string} opts.query - Search query
 * @param {string} [opts.workspace='default'] - Workspace to search
 * @param {number} [opts.topK=5] - Max results
 * @param {string} [opts.dataDir] - Override data directory
 * @returns {Promise<{ snippets: Array<{ id: string, title?: string, snippet: string, score: number }>, query: string } | { error: string, code: string, hint: string }>}
 */
export async function semanticSearch(opts) {
  const {
    query,
    workspace = "default",
    topK = DEFAULT_SEMANTIC_TOP_K,
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
  } = opts || {};

  if (typeof query !== "string") {
    return { error: "query is required", code: "INVALID_INPUT", hint: "Use ?q=your+search+term" };
  }

  const q = query.trim();
  if (!q) return { snippets: [], query: q };

  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars.",
    };
  }

  const cacheTop = Math.min(topK, MAX_SNIPPETS);
  const cacheKey = `sem\t${workspace}\t${q}\t${cacheTop}\t${dataDir}`;
  const hit = searchResultCache.get(cacheKey);
  if (hit && Date.now() - hit.at < SEARCH_CACHE_TTL_MS) {
    return hit.value;
  }

  const queryEmbedding = await embedText(q);
  if (!queryEmbedding) {
    return {
      error: "Embeddings unavailable",
      code: "EMBEDDINGS_UNAVAILABLE",
      hint: "Set OPENAI_API_KEY to enable semantic search.",
    };
  }

  const dataPath = getDataPath(dataDir, workspace);
  const docs = await loadIndexAsync(dataPath);
  const withEmbedding = docs.filter((d) => Array.isArray(d.embedding) && d.embedding.length > 0);
  if (withEmbedding.length === 0) {
    const empty = { snippets: [], query: q };
    searchCacheSet(cacheKey, empty);
    return empty;
  }

  const t0 = Date.now();
  const scored = withEmbedding.map((doc) => {
    const sim = cosineSimilarity(queryEmbedding, doc.embedding);
    const content = doc.content || "";
    const snippet =
      content.length <= SNIPPET_LENGTH ? content : content.slice(0, SNIPPET_LENGTH) + "…";
    return { id: doc.id, title: doc.title, snippet, score: sim };
  });
  scored.sort((a, b) => b.score - a.score);
  recordRagRetrievalDuration(Date.now() - t0);

  const snippets = scored.slice(0, Math.min(topK, MAX_SNIPPETS));

  const isRelevant = (s) => s.score >= RAG_RELEVANCE_THRESHOLD;
  const precisionAtK = (k) => {
    const slice = snippets.slice(0, k);
    if (slice.length === 0) return 0;
    return slice.filter(isRelevant).length / slice.length;
  };
  recordRagPrecision({ p1: precisionAtK(1), p3: precisionAtK(3), p5: precisionAtK(5) });

  let mrr = 0;
  for (let i = 0; i < snippets.length; i++) {
    if (isRelevant(snippets[i])) { mrr = 1 / (i + 1); break; }
  }
  recordRagMrr(mrr);
  recordRagChunksRetrieved(workspace, snippets.length);

  const out = { snippets, query: q };
  searchCacheSet(cacheKey, out);
  return out;
}

/**
 * Fetch a single indexed document by id (for agent drill-down after search).
 * @param {Object} opts
 * @param {string} opts.id - Document uuid
 * @param {string} [opts.workspace='default']
 * @param {string} [opts.dataDir]
 * @returns {{ id: string, title?: string, content: string, createdAt?: string } | { error: string, code: string, hint?: string }}
 */
export async function getDocumentById(opts) {
  const {
    id,
    workspace = "default",
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
  } = opts || {};

  if (typeof id !== "string" || !id.trim()) {
    return { error: "id is required", code: "INVALID_INPUT", hint: "Pass the document id from search_context or list_context." };
  }

  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars.",
    };
  }

  const dataPath = getDataPath(dataDir, workspace);
  const docs = await loadIndexAsync(dataPath);
  const doc = docs.find((d) => d && d.id === id.trim());
  if (!doc) {
    return { error: "Document not found", code: "NOT_FOUND", hint: "Use list_context or search_context to find valid ids." };
  }

  return {
    id: doc.id,
    title: doc.title,
    content: doc.content || "",
    createdAt: doc.createdAt,
  };
}

/**
 * Indexed documents with their full text.
 * @param {{ workspace?: string, dataDir?: string }} opts
 * @returns {Promise<Array<{ id: string, title?: string, content: string }>>}
 */
export async function loadDocuments({ workspace = "default", dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR } = {}) {
  if (!WORKSPACE_PATTERN.test(workspace)) return [];
  const docs = await loadIndexAsync(getDataPath(dataDir, workspace));
  return docs.filter((d) => d?.id && d.content).map((d) => ({ id: d.id, title: d.title, content: d.content }));
}

/**
 * List indexed documents for a workspace.
 * @param {Object} opts
 * @param {string} [opts.workspace='default'] - Workspace
 * @param {string} [opts.dataDir] - Override data directory
 * @returns {{ items: Array<{ id: string, title?: string, createdAt: string }> } | { error: string, code: string, hint: string }}
 */
export async function list(opts) {
  const {
    workspace = "default",
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
  } = opts || {};

  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars.",
    };
  }

  const dataPath = getDataPath(dataDir, workspace);
  const docs = await loadIndexAsync(dataPath);

  const items = docs.map((d) => ({
    id: d.id,
    title: d.title || "(untitled)",
    createdAt: d.createdAt,
  }));

  return { items };
}

/**
 * Keep the newest indexed document for each title.
 * @param {Object} opts
 * @param {string} [opts.workspace='default']
 * @param {string} [opts.dataDir]
 */
export async function compactDuplicateTitles(opts) {
  const {
    workspace = "default",
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
  } = opts || {};

  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars.",
    };
  }

  const dataPath = getDataPath(dataDir, workspace);
  const docs = await loadIndexAsync(dataPath);
  const newestByTitle = new Map();
  for (const doc of docs) {
    const key = String(doc?.title || "").trim();
    if (!key) continue;
    const prev = newestByTitle.get(key);
    if (!prev || String(doc.createdAt || "") >= String(prev.createdAt || "")) {
      newestByTitle.set(key, doc);
    }
  }

  const kept = [];
  const seenTitles = new Set();
  let removed = 0;
  for (const doc of docs) {
    const key = String(doc?.title || "").trim();
    if (!key) {
      kept.push(doc);
      continue;
    }
    const newest = newestByTitle.get(key);
    if (newest && doc.id === newest.id && !seenTitles.has(key)) {
      kept.push(doc);
      seenTitles.add(key);
    } else {
      removed++;
    }
  }

  if (removed > 0) {
    await saveIndexAsync(dataPath, kept);
    clearKnowledgeSearchCache(workspace);
  }
  return { ok: true, workspace, removed, documentCount: kept.length };
}

/**
 * Remove indexed documents that match a title.
 * @param {Object} opts
 * @param {string} opts.title
 * @param {string} [opts.workspace='default']
 * @param {string} [opts.dataDir]
 */
export async function removeDocumentsByTitle(opts) {
  const {
    title,
    workspace = "default",
    dataDir = process.env.KNOWLEDGE_DATA_DIR || DEFAULT_DATA_DIR,
  } = opts || {};

  const wanted = typeof title === "string" ? title.trim() : "";
  if (!wanted) {
    return { error: "title is required", code: "INVALID_INPUT", hint: "Send a document title to remove." };
  }
  if (!WORKSPACE_PATTERN.test(workspace)) {
    return {
      error: "Invalid workspace",
      code: "INVALID_INPUT",
      hint: "Workspace must be alphanumeric, 1–50 chars.",
    };
  }

  const dataPath = getDataPath(dataDir, workspace);
  const docs = await loadIndexAsync(dataPath);
  const kept = docs.filter((d) => String(d?.title || "").trim() !== wanted);
  const removed = docs.length - kept.length;
  if (removed > 0) {
    await saveIndexAsync(dataPath, kept);
    clearKnowledgeSearchCache(workspace);
  }
  return { ok: true, workspace, title: wanted, removed };
}
