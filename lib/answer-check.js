/**
 * Checks an answer against the documents it was based on, one statement at a time.
 *
 * The check compares wording, numbers, times and names. It makes no model call, so it
 * costs nothing and gives the same result every time. It cannot see that two
 * differently worded sentences mean the same thing, so "unsupported" means "no
 * matching text", not "false".
 */
import { tokenize } from "./passage-ranking.js";

const MAX_CLAIMS = 60;
const MAX_DOCUMENT_CHARS = 3_000_000;
const MAX_UNIT_CHARS = 400;
const MAX_WINDOW = 3;
const SUPPORTED_COVERAGE = 0.6;
const DIFFERS_COVERAGE = 0.5;
const CLOSE_COVERAGE = 0.75;
const CLOSE_OPPOSITE_COVERAGE = 0.6;

const WORD_NUMBERS = new Map(
  ("two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty")
    .split(" ").map((w, i) => [w, String(i + 2)]),
);
for (const [w, n] of [["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90]]) WORD_NUMBERS.set(w, String(n));
const MAGNITUDES = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };

const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|approx|no|dr|mr|mrs|ms|st|jr|sr|inc|ltd|co|fig|sec|[A-Za-z]|[ap]\.m)\.$/i;
const LIST_MARKER = /^\s*(?:[-*•]|\d{1,3}[.)])\s+/;
const NEGATION = /\b(?:not|no|never|cannot|without|none|nor|prohibited|forbidden|banned)\b|n[’']t\b/i;
const NOT_A_NEGATION = /\b(?:no|not) (?:more|less|fewer|later|earlier|only|just)\b/gi;
const DECLINE = /\b(?:fell|falls?|falling|fallen|down|dropp?(?:ed|ing|s)?|declin(?:e[ds]?|ing)|decreas(?:e[ds]?|ing)|loss(?:es)?|lost|los(?:e|ing)|shrank|shrunk|deficit|below|negative|minus)\b/i;
const SIGN = /(?<![\p{L}\d)])(?<![\d%]\s*)[$€£]?(?:[-−–]|(?:minus|negative)\s+)[$€£]?(?=\d)/giu;
const MINUS = "\u0001";
const OPPOSITES = new Map();
for (const pair of [
  "approved rejected", "approved denied", "accepted rejected", "accepted declined", "passed failed", "won lost", "open closed",
  "opens closes", "rose fell", "rising falling", "grew shrank", "increased decreased", "up down", "higher lower", "more less", "more fewer",
  "maximum minimum", "before after", "includes excludes", "included excluded", "required optional", "mandatory optional", "starts ends",
  "begins ends", "gained lost", "above below", "hired fired", "profit loss", "first last", "buy sell", "bought sold",
]) {
  const [a, b] = pair.split(" ");
  OPPOSITES.set(a, [...(OPPOSITES.get(a) || []), b]);
  OPPOSITES.set(b, [...(OPPOSITES.get(b) || []), a]);
}
const ABOUT_THE_DOCUMENTS = /\b(?:documents?|passages?|notes|files?|sources?)\b.*(?:\b(?:not|no|nothing|neither)\b|n[’']t\b)|\b(?:not|no|nothing|neither|couldn[’']t|can[’']t)\b.*\b(?:in|from) (?:the|your|these|those) (?:documents?|passages?|notes|files?|sources?)\b/i;
const CONVERSATIONAL = /^(?:i|i[’']m|i[’']ve|i[’']ll|i[’']d|let me|sure|hope|hello|hi|thanks|feel free|please let)\b/i;

/** Sentence ranges in text. Lines are always separate, so lists and table rows are too. */
export function splitStatements(text) {
  const out = [];
  let lineStart = 0;
  for (const line of String(text || "").split("\n")) {
    const marker = LIST_MARKER.exec(line)?.[0].length || 0;
    let start = marker;
    const push = (end) => {
      const raw = line.slice(start, end);
      const lead = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (trimmed) out.push({ start: lineStart + start + lead, end: lineStart + start + lead + trimmed.length, text: trimmed });
      start = end;
    };
    const boundary = /[.!?]+["'”’)\]]*(?=\s|$)/g;
    for (let m; (m = boundary.exec(line)); ) {
      const end = m.index + m[0].length;
      const before = line.slice(start, m.index + 1);
      const after = line.slice(end).trimStart();
      if (m[0] === "." && ABBREVIATION.test(before) && !(/[ap]\.m\.$/i.test(before) && /^(?:\p{Lu}|\[|$)/u.test(after))) continue;
      push(end);
    }
    push(line.length);
    lineStart += line.length + 1;
  }
  return out;
}

const pad = (n) => String(n).padStart(2, "0");
const plainNumber = (n) => String(Number(Number(n).toFixed(6)));
const signed = (sign, n) => (sign && n !== "0" ? `-${n}` : n);
const flipSign = (n) => (n.startsWith("-") ? n.slice(1) : `-${n}`);

/** Content words, and numbers in one spelling: 9 p.m. and 21:00 match, as do 1,200 and 1.2k. */
export function readFacts(text) {
  const digits = new Set();
  const words = new Set();
  let rest = String(text || "").replace(/\b(?:can|won|shan)[’']t\b|n[’']t\b/gi, " not ").replace(SIGN, MINUS);
  const take = (pattern, toFact) => {
    rest = rest.replace(pattern, (...m) => {
      const fact = toFact(...m);
      if (fact == null) return m[0];
      digits.add(fact);
      return " ";
    });
  };
  take(/\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?\s?m\b\.?/gi, (_, h, min, half) =>
    Number(h) > 12 ? null : `t${pad((Number(h) % 12) + (half.toLowerCase() === "p" ? 12 : 0))}:${min || "00"}`);
  take(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, min) => `t${pad(h)}:${min}`);
  take(/\b(noon|midday|midnight)\b/gi, (_, w) => (w.toLowerCase() === "midnight" ? "t00:00" : "t12:00"));
  take(/(\u0001?)(\d[\d,]*(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/gi, (_, sign, n) => `${signed(sign, plainNumber(n.replace(/,/g, "")))}%`);
  take(/(\u0001?)(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|million|bn|billion)\b/gi, (_, sign, n, unit) => signed(sign, plainNumber(n.replace(/,/g, "") * MAGNITUDES[unit.toLowerCase()])));
  take(/(?<![\p{L}\d])(\u0001?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:st|nd|rd|th)?(?![\p{L}\d])/giu, (_, sign, n, fraction) => signed(sign, plainNumber(n.replace(/,/g, "") + (fraction || ""))));
  rest = rest.replace(/\p{L}+/gu, (w) => {
    const n = WORD_NUMBERS.get(w.toLowerCase());
    if (n) words.add(n);
    return n ? " " : w;
  });
  return { terms: new Set(tokenize(rest)), digits, words };
}

/** Capitalised words that are not just starting the sentence. */
function readNames(text) {
  const names = new Set();
  const words = [...text.matchAll(/\p{L}[\p{L}'’]*/gu)];
  words.forEach((m, i) => {
    const capital = /^\p{Lu}\p{Ll}/u.test(m[0]);
    const startsPair = i === 0 && /^\p{Lu}\p{Ll}/u.test(words[1]?.[0] || "");
    if (capital && (i > 0 || startsPair)) for (const t of tokenize(m[0])) names.add(t);
  });
  return names;
}

const isNegated = (text) => NEGATION.test(text.replace(NOT_A_NEGATION, " "));
const readWords = (text) => new Set(text.toLowerCase().match(/\p{L}+/gu) || []);

/** The claim uses a word whose opposite is in the passage, and neither text has both. */
function saysOpposite(claimWords, span) {
  const inSpan = (w) => span.some((u) => u.all.has(w));
  return [...claimWords].some((w) => !inSpan(w) && OPPOSITES.get(w)?.some((o) => inSpan(o) && !claimWords.has(o)));
}

function splitDocument(content) {
  const units = [];
  // A line that continues in lower case was wrapped, as in text taken from a PDF.
  const unwrapped = content.replace(/\n(?=[ \t]*\p{Ll})/gu, " ");
  for (const s of splitStatements(unwrapped)) {
    for (let at = s.start; at < s.end; ) {
      let end = Math.min(s.end, at + MAX_UNIT_CHARS);
      const space = content.lastIndexOf(" ", end);
      if (end < s.end && space > at + MAX_UNIT_CHARS / 2) end = space;
      units.push({ start: at, end });
      at = end;
      while (at < s.end && /\s/.test(content[at])) at++;
    }
  }
  return units;
}

function indexDocuments(docs) {
  const units = [];
  const byFact = new Map();
  let chars = 0;
  let partial = false;
  for (const doc of docs) {
    const content = String(doc.content || "");
    if (chars + content.length > MAX_DOCUMENT_CHARS) {
      partial = true;
      continue;
    }
    chars += content.length;
    const title = readFacts(doc.title).terms;
    for (const range of splitDocument(content)) {
      const text = content.slice(range.start, range.end);
      const unit = { ...range, doc, title, ...readFacts(text), names: readNames(text), all: readWords(text), negated: isNegated(text), declines: DECLINE.test(text) };
      for (const fact of [...unit.terms, ...unit.digits, ...unit.words]) {
        if (!byFact.has(fact)) byFact.set(fact, []);
        byFact.get(fact).push(units.length);
      }
      units.push(unit);
    }
  }
  return { units, byFact, partial };
}

function compare(claim, span) {
  const has = (key, fact) => span.some((u) => u[key].has(fact));
  // "-5%" and "fell 5%" agree: the minus sign may be a word on the other side.
  const hasFlipped = (n) => span.some((u) => (n.startsWith("-") ? u : claim).declines && u.digits.has(flipSign(n)) && (!u.terms.size || [...claim.terms].some((t) => u.terms.has(t))));
  const hasNumber = (n) => has("digits", n) || has("words", n) || hasFlipped(n);
  const found = [...claim.terms].filter((t) => has("terms", t) || span[0].title.has(t));
  const inText = [...claim.terms].some((t) => has("terms", t));
  const coverage = claim.terms.size ? found.length / claim.terms.size : 1;
  const numbersFound = [...claim.digits, ...claim.words].filter(hasNumber).length;
  if (!inText && !numbersFound) return null;

  const missingDigits = [...claim.digits].filter((n) => !hasNumber(n));
  const missingWords = [...claim.words].filter((n) => !hasNumber(n));
  const otherNumber = span.some((u) => [...u.digits, ...u.words].some((n) => !claim.digits.has(n) && !claim.words.has(n)));
  const missingNames = [...claim.names].filter((n) => claim.terms.has(n) && !found.includes(n));
  const otherName = span.some((u) => [...u.names].some((n) => !claim.terms.has(n)));
  const opposite = (span.length === 1 && span[0].negated !== claim.negated) !== saysOpposite(claim.all, span);

  let status = "unsupported";
  let reason;
  if ((missingDigits.length || missingWords.length) && otherNumber) reason = "number";
  else if (missingNames.length && otherName) reason = "name";
  else if (opposite) reason = "opposite";
  const otherTerms = claim.terms.size - missingNames.length;
  const closeness = reason === "name" ? (otherTerms > 1 ? found.length / otherTerms : 0) : coverage;
  if (reason) status = closeness >= DIFFERS_COVERAGE ? "differs" : "unsupported";
  else if (!missingDigits.length && !missingWords.length && !missingNames.length && coverage >= SUPPORTED_COVERAGE) status = "supported";
  return { status, reason: status === "differs" ? reason : undefined, span, score: closeness + numbersFound * 0.1 };
}

function findBest(claim, { units, byFact }) {
  const near = new Set();
  for (const fact of [...claim.terms, ...claim.digits, ...claim.words]) for (const i of byFact.get(fact) || []) near.add(i);

  let differs = null;
  for (let size = 1; size <= MAX_WINDOW; size++) {
    let supported = null;
    for (const hit of near) {
      for (let first = hit - size + 1; first <= hit; first++) {
        const span = units.slice(Math.max(0, first), first + size);
        if (first < 0 || span.length < size || span.at(-1).doc !== span[0].doc) continue;
        const result = compare(claim, span);
        if (!result || result.status === "unsupported") continue;
        if (claim.cited.has(span[0].doc.id)) result.score += 0.05;
        if (result.status === "supported" && result.score > (supported?.score ?? 0)) supported = result;
        if (result.status === "differs" && result.score > (differs?.score ?? 0) + (size > 1 ? 0.1 : 0)) differs = result;
      }
    }
    if (supported) return supported;
    // A single close sentence with another number beats piecing the claim together from its neighbours.
    if (differs && differs.score >= (differs.reason === "opposite" ? CLOSE_OPPOSITE_COVERAGE : CLOSE_COVERAGE)) return differs;
  }
  return differs;
}

function readClaims(answer, docs) {
  const idsByTitle = new Map();
  for (const d of docs) {
    const key = String(d.title || "").trim().toLowerCase();
    if (key) idsByTitle.set(key, [...(idsByTitle.get(key) || []), d.id]);
  }
  const claims = [];
  for (const s of splitStatements(answer)) {
    const cited = new Set();
    const text = s.text.replace(/\[([^\]]+)\]/g, (_, title) => {
      for (const id of idsByTitle.get(title.trim().toLowerCase()) || []) cited.add(id);
      return " ";
    }).trim();
    if (!/[\p{L}\p{N}]/u.test(text)) {
      const previous = claims.at(-1);
      if (previous && cited.size && !answer.slice(previous.end, s.start).includes("\n")) {
        previous.end = s.end;
        for (const id of cited) previous.cited.add(id);
      }
      continue;
    }
    const facts = readFacts(text);
    const size = facts.terms.size + facts.digits.size + facts.words.size;
    const skip = size < 2 || /[?:]$/.test(text) || CONVERSATIONAL.test(text) || ABOUT_THE_DOCUMENTS.test(text);
    claims.push({ ...facts, start: s.start, end: s.end, cited, skip, names: readNames(text), all: readWords(text), negated: isNegated(text), declines: DECLINE.test(text) });
  }
  return claims.filter((c) => !c.skip);
}

/**
 * @param {string} answer
 * @param {Array<{ id: string, title?: string, content?: string }>} docs
 * @returns {{ claims: Array<{ start: number, end: number, text: string, status: "supported" | "differs" | "unsupported",
 *   reason?: "number" | "name" | "opposite", source?: { id: string, title: string, start: number, end: number, quote: string } }>,
 *   counts: { supported: number, differs: number, unsupported: number }, documents: number, partial: boolean }}
 */
export function checkAnswer(answer, docs) {
  const text = String(answer || "");
  const counts = { supported: 0, differs: 0, unsupported: 0 };
  const all = docs.length ? readClaims(text, docs) : [];
  const index = indexDocuments(all.length ? docs : []);
  const claims = all.slice(0, MAX_CLAIMS).map((claim) => {
    const best = findBest(claim, index);
    const status = best?.status || "unsupported";
    counts[status]++;
    const out = { start: claim.start, end: claim.end, text: text.slice(claim.start, claim.end), status };
    if (!best) return out;
    const { doc, start } = best.span[0];
    const { end } = best.span.at(-1);
    if (best.reason) out.reason = best.reason;
    out.source = { id: doc.id, title: doc.title || "Untitled", start, end, quote: String(doc.content).slice(start, end) };
    return out;
  });
  return { claims, counts, documents: docs.length, partial: index.partial || all.length > MAX_CLAIMS };
}
