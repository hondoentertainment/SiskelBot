/**
 * Term-based passage ranking (BM25) for knowledge search.
 * Lets a plain question such as "When does the garage close?" find the paragraph
 * that answers it, without needing embeddings.
 */
const K1 = 1.2;
const B = 0.75;
const TITLE_BOOST = 1.5;
const PHRASE_BOOST = 5;
const MIN_RELATIVE_SCORE = 0.25;

const STOPWORDS = new Set(
  ("a about after all also am an and any are as at be because been before being but by can could did do does doing " +
    "for from get give had has have he her him his how i if in into is it its just let like make me my need no not of " +
    "on or our out please she should so some tell than that the their them then there these they this those to too up " +
    "us use was we were what when where which while who whom whose why will with would you your").split(" "),
);

function stem(word) {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && (w.endsWith("ed") || w.endsWith("es"))) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

/** Lowercased, stemmed content words. Stopwords are dropped. */
export function tokenize(text) {
  const words = String(text || "").toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) || [];
  return words.filter((w) => !STOPWORDS.has(w)).map(stem);
}

/** Split text into passages of at most maxChars, on paragraph, sentence, then word boundaries. */
export function splitPassages(text, maxChars) {
  const passages = [];
  let current = "";
  const flush = () => {
    if (current.trim()) passages.push(current.trim());
    current = "";
  };
  const add = (piece, joiner) => {
    if (current && current.length + joiner.length + piece.length > maxChars) flush();
    current = current ? current + joiner + piece : piece;
  };
  for (const paragraph of String(text || "").split(/\n\s*\n/)) {
    const p = paragraph.trim();
    if (!p) continue;
    if (p.length <= maxChars) {
      add(p, "\n\n");
      continue;
    }
    flush();
    for (const sentence of p.split(/(?<=[.!?])\s+|\n+/)) {
      if (sentence.length <= maxChars) {
        add(sentence, " ");
        continue;
      }
      flush();
      let rest = sentence;
      while (rest.length > maxChars) {
        const space = rest.lastIndexOf(" ", maxChars);
        const cut = space > maxChars / 2 ? space : maxChars;
        passages.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      current = rest;
    }
    flush();
  }
  flush();
  return passages;
}

/**
 * Rank passages from docs against a query, best first.
 * @param {Array<{ id: string, title?: string, content?: string }>} docs
 * @param {string} query
 * @param {{ passageChars: number, perDoc: number, limit: number }} opts
 * @returns {Array<{ id: string, title?: string, snippet: string, score: number }>}
 */
export function rankPassages(docs, query, { passageChars, perDoc, limit }) {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const phrase = query.trim().toLowerCase();

  const passages = [];
  const docFrequency = new Map();
  let totalLength = 0;
  for (const doc of docs) {
    const titleTerms = new Set(tokenize(doc.title));
    for (const snippet of splitPassages(doc.content, passageChars)) {
      const tokens = tokenize(snippet);
      const counts = new Map();
      for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
      for (const term of terms) {
        if (counts.has(term) || titleTerms.has(term)) docFrequency.set(term, (docFrequency.get(term) || 0) + 1);
      }
      totalLength += tokens.length;
      passages.push({ doc, snippet, counts, titleTerms, length: tokens.length });
    }
  }
  const averageLength = totalLength / passages.length || 1;

  const scored = [];
  for (const p of passages) {
    let score = 0;
    for (const term of terms) {
      const tf = p.counts.get(term) || 0;
      const inTitle = p.titleTerms.has(term);
      if (!tf && !inTitle) continue;
      const df = docFrequency.get(term);
      const idf = Math.log(1 + (passages.length - df + 0.5) / (df + 0.5));
      score += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * p.length) / averageLength)));
      if (inTitle) score += idf * TITLE_BOOST;
    }
    if (score <= 0) continue;
    if (p.snippet.toLowerCase().includes(phrase)) score += PHRASE_BOOST;
    scored.push({ id: p.doc.id, title: p.doc.title, snippet: p.snippet, score });
  }
  scored.sort((a, b) => b.score - a.score);

  const best = scored[0]?.score || 0;
  const perDocCount = new Map();
  const seen = new Set();
  const out = [];
  for (const s of scored) {
    if (out.length >= limit || s.score < best * MIN_RELATIVE_SCORE) break;
    const used = perDocCount.get(s.id) || 0;
    const key = `${String(s.title || "").trim().toLowerCase()}\n${s.snippet}`;
    if (used >= perDoc || seen.has(key)) continue;
    seen.add(key);
    perDocCount.set(s.id, used + 1);
    out.push({ ...s, score: Math.round(s.score * 1000) / 1000 });
  }
  return out;
}
