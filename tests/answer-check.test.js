import test from "node:test";
import assert from "node:assert/strict";
import { checkAnswer, splitStatements, readFacts } from "../lib/answer-check.js";

const docs = [
  {
    id: "garage",
    title: "Parking guide",
    content: "The garage opens at 7am every day. It closes at 9 p.m. on weekdays. On weekends it closes at 11 p.m.\n\nVisitors pay $4 per hour, up to a daily maximum of $24. Overnight parking is not allowed.\n\nLost tickets cost $30. Call Maria Lopez at the front desk to report one.",
  },
  {
    id: "leave",
    title: "Leave policy",
    content: "Full-time staff earn 15 days of paid vacation per year.\nUp to five unused days can be carried into the next year.\nRequests go to your manager at least two weeks in advance.\nParental leave lasts 12 weeks and is paid at 80% of salary.",
  },
  {
    id: "report",
    title: "Q3 report",
    content: "Revenue rose 12% to $1.2 million in the third quarter.\nThe Denver office\nadded 14 employees, while Austin closed in August.\nCustomer churn fell from 5.1% to 4.3%.",
  },
];

const CASES = [
  // Statements the documents back up, including rewording.
  ["The garage opens at 7am every day.", "supported", "garage"],
  ["On weekdays the garage closes at 9pm.", "supported", "garage"],
  ["It closes at 21:00 on weekdays [Parking guide].", "supported", "garage"],
  ["Parking costs visitors $4 per hour, with a daily maximum of $24.", "supported", "garage"],
  ["You cannot park overnight; overnight parking isn't allowed.", "supported", "garage"],
  ["A lost ticket costs $30.", "supported", "garage"],
  ["Report lost tickets to Maria Lopez at the front desk.", "supported", "garage"],
  ["Full-time staff earn fifteen days of paid vacation each year.", "supported", "leave"],
  ["You can carry 5 unused days into the next year.", "supported", "leave"],
  ["Parental leave is 12 weeks, paid at 80 percent of salary.", "supported", "leave"],
  ["Revenue rose 12% to $1,200,000 in the third quarter.", "supported", "report"],
  ["The Denver office added 14 employees.", "supported", "report"],
  // One detail is wrong.
  ["The garage closes at 10pm on weekdays.", "differs", "garage"],
  ["It closes at 11 p.m. on weekdays.", "differs", "garage"],
  ["Visitors pay $6 per hour.", "differs", "garage"],
  ["Overnight parking is allowed.", "differs", "garage"],
  ["Call Maria Gomez at the front desk to report a lost ticket.", "differs", "garage"],
  ["Full-time staff earn 20 days of paid vacation per year.", "differs", "leave"],
  ["Parental leave lasts 12 weeks and is paid at 100% of salary.", "differs", "leave"],
  ["Revenue rose 21% in the third quarter.", "differs", "report"],
  // Nothing in the documents says this.
  ["Electric cars charge for free on level two.", "unsupported"],
  ["Staff receive a $500 wellness stipend.", "unsupported"],
  ["The company was founded in 1998 in Portland.", "unsupported"],
  ["Bicycles may be stored beside the elevator.", "unsupported"],
];

for (const [answer, status, source] of CASES) {
  test(`${status}: ${answer}`, () => {
    const { claims } = checkAnswer(answer, docs);
    assert.deepEqual(claims.map((c) => [c.status, c.source?.id]), [[status, source]]);
  });
}

test("known limit: details swapped within one sentence are not noticed", () => {
  assert.equal(checkAnswer("The Austin office added 14 employees.", docs).claims[0].status, "supported");
});

test("the quoted passage is the exact text at the reported position", () => {
  const { claims } = checkAnswer("Lost tickets cost $30 [Parking guide]. Parental leave lasts 12 weeks.", docs);
  assert.deepEqual(claims.map((c) => c.source.quote), ["Lost tickets cost $30.", "Parental leave lasts 12 weeks and is paid at 80% of salary."]);
  for (const { source } of claims) {
    assert.equal(docs.find((d) => d.id === source.id).content.slice(source.start, source.end), source.quote);
  }
});

test("positions point at the statement, and a trailing citation belongs to it", () => {
  const answer = "Here is what I found:\n- It closes at 9pm on weekdays. [Parking guide]\n- Want the weekend hours?";
  const { claims, counts } = checkAnswer(answer, docs);
  assert.deepEqual(claims.map((c) => answer.slice(c.start, c.end)), ["It closes at 9pm on weekdays. [Parking guide]"]);
  assert.deepEqual(counts, { supported: 1, differs: 0, unsupported: 0 });
});

test("small talk and statements about the documents are not checked", () => {
  const answer = "Sure, happy to help. The documents do not mention holiday hours. I could not find that in your notes. Let me know.";
  assert.deepEqual(checkAnswer(answer, docs).claims, []);
});

test("a fact spread over neighbouring lines is found", () => {
  const list = [{ id: "h", title: "Library", content: "Opening hours\nMonday: 10am to 6pm\nSunday: closed" }];
  assert.equal(checkAnswer("Opening hours on Monday are 10am to 6pm.", list).claims[0].status, "supported");
});

test("no documents, empty answers and odd input are handled", () => {
  assert.deepEqual(checkAnswer("The garage closes at 9pm.", []).claims, []);
  assert.deepEqual(checkAnswer("", docs).claims, []);
  assert.deepEqual(checkAnswer(null, [{ id: "x" }]).claims, []);
});

test("statements split on sentences but not on abbreviations or decimals", () => {
  assert.deepEqual(splitStatements("1. Dr. Lee arrives at 9 a.m. on Monday. Bring 2.5 kg, e.g. rice.").map((s) => s.text),
    ["Dr. Lee arrives at 9 a.m. on Monday.", "Bring 2.5 kg, e.g. rice."]);
});

test("numbers are read in one spelling", () => {
  const same = (a, b) => assert.deepEqual([...readFacts(a).digits], [...readFacts(b).digits]);
  same("9 p.m.", "21:00");
  same("noon", "12pm");
  same("1,200,000", "1.2 million");
  same("80%", "80 percent");
  same("3rd", "3");
});

test("a large library is checked quickly", () => {
  const big = Array.from({ length: 40 }, (_, d) => ({
    id: `d${d}`, title: `Manual ${d}`,
    content: Array.from({ length: 800 }, (_, i) => `Section ${i} of the manual explains how unit ${d * 1000 + i} handles pressure and heat.`).join(" "),
  }));
  const answer = Array.from({ length: 30 }, (_, i) => `Unit ${i * 1000 + 5} handles pressure and heat.`).join(" ");
  const started = performance.now();
  const { counts } = checkAnswer(answer, big);
  assert.equal(counts.supported, 30);
  assert.ok(performance.now() - started < 10_000);
  console.log(`checked in ${Math.round(performance.now() - started)} ms`);
});

test("a minus sign counts, and a written-out number must be in the documents", () => {
  const status = (claim, content) => checkAnswer(claim, [{ id: "d", title: "Notes", content }]).claims[0].status;
  for (const [claim, content, expected] of [
    ["Revenue was $20 million.", "Revenue was -$20 million.", "differs"],
    ["Revenue was -$20 million.", "Revenue was $-20 million.", "supported"],
    ["The freezer stays at 18 degrees.", "The freezer stays at −18 degrees.", "differs"],
    ["The freezer stays at minus 18 degrees.", "The freezer stays at -18 degrees.", "supported"],
    ["Margin growth was 5%.", "Margin growth was -5%.", "differs"],
    ["Store sales fell 5% in May.", "Store sales in May: -5%.", "supported"],
    ["Store sales rose 5% in May.", "Store sales in May: -5%.", "differs"],
    ["Store sales fell 5% in May.", "Store sales in May were flat. Online returns: -5%.", "differs"],
    ["Store sales fell 5% in May.", "Store sales in May\n-5%", "supported"],
    ["Children aged 5 to 10 enter free.", "Children aged 5-10 enter free.", "supported"],
    ["Visitors may bring twenty bags.", "Visitors may bring bags.", "unsupported"],
    ["Visitors may bring twenty bags.", "Visitors may bring 20 bags.", "supported"],
  ]) assert.equal(status(claim, content), expected, `${claim} / ${content}`);
});
