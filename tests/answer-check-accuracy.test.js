import test from "node:test";
import assert from "node:assert/strict";
import { checkAnswer } from "../lib/answer-check.js";

/**
 * Labelled statements about documents that did not shape the rules' own tests.
 * Kept to show when a change makes the check less accurate.
 */
const DOCS_1 = [
  {
    "id": "lease",
    "title": "Lease agreement",
    "content": "The lease begins on March 1, 2026 and runs for 18 months. Monthly rent is $2,150, due on the first of each month. A late fee of $75 applies after a five-day grace period.\n\nThe tenant must give 60 days' written notice before moving out. The security deposit of $2,150 is returned within 21 days, less any deductions for damage. Pets are permitted with a one-time fee of $300; no more than two animals may live in the unit. Smoking is prohibited everywhere on the property. The landlord, Priya Raman, is responsible for plumbing and heating repairs, and will respond to emergencies within 24 hours."
  },
  {
    "id": "rec",
    "title": "Sourdough notes",
    "content": "Mix 500 g bread flour with 350 g water and rest 45 minutes. Add 100 g starter and 10 g salt. Bulk ferment for 4 to 6 hours at 76°F, folding every 30 minutes. Shape, then refrigerate overnight.\n\nBake covered at 475°F for 20 minutes, then uncovered at 450°F for 25 minutes. Let the loaf cool for at least an hour before slicing."
  },
  {
    "id": "min",
    "title": "Board minutes",
    "content": "Present: Omar Haddad, Jill Tran, Peter Novak.\nThe board approved the 2026 budget of $4.3 million by a vote of 5 to 2.\nJill Tran will lead the search for a new executive director, with candidates presented in June.\nThe proposal to sell the Elm Street building was rejected.\nNext meeting: Tuesday, April 14 at 6:30 pm in the library."
  }
];

const STATEMENTS_1 = [
  ["The lease runs for 18 months, starting March 1, 2026.", "supported"],
  ["Rent is $2,150 a month and is due on the 1st.", "supported"],
  ["You have to give 60 days of written notice before you move out.", "supported"],
  ["Your deposit comes back within 21 days, minus deductions for damage.", "supported"],
  ["Pets are allowed for a one-time $300 fee.", "supported"],
  ["You can't smoke anywhere on the property.", "supported"],
  ["Priya Raman handles plumbing and heating repairs.", "supported"],
  ["The dough needs 500 g of bread flour and 350 g of water.", "supported"],
  ["Bake it covered at 475°F for 20 minutes.", "supported"],
  ["Wait at least an hour before you slice the loaf.", "supported"],
  ["The board passed the 2026 budget of $4.3 million, 5 to 2.", "supported"],
  ["Jill Tran is leading the search for an executive director.", "supported"],
  ["The board rejected the proposal to sell the Elm Street building.", "supported"],
  ["The next meeting is on Tuesday, April 14 at 6:30 PM.", "supported"],
  ["The lease runs for 12 months.", "differs"],
  ["Monthly rent is $2,510.", "differs"],
  ["The late fee is $50 after a five-day grace period.", "differs"],
  ["You must give 30 days' written notice before moving out.", "differs"],
  ["The security deposit is returned within 30 days.", "differs"],
  ["Smoking is permitted on the property.", "differs"],
  ["Bake covered at 425°F for 20 minutes.", "differs"],
  ["Add 100 g starter and 20 g salt.", "differs"],
  ["Omar Haddad will lead the search for a new executive director.", "differs"],
  ["The proposal to sell the Elm Street building was approved.", "differs"],
  ["The next meeting is Tuesday, April 21 at 6:30 pm.", "differs"],
  ["The building has a gym and a rooftop pool.", "unsupported"],
  ["Utilities such as water and electricity are included.", "unsupported"],
  ["Brush the crust with olive oil before serving.", "unsupported"],
  ["The board hired a new accounting firm in Chicago.", "unsupported"],
  ["Renters insurance is required at $100,000 of coverage.", "unsupported"],
];

const DOCS_2 = [
  {
    "id": "a",
    "title": "Employee handbook",
    "content": "Office hours are 8:30 am to 5 pm, Monday through Friday. Remote work is available up to three days a week with approval from your team lead. Expense reports must be submitted within 30 days of purchase, and receipts are required for anything over $25.\n\nEmployees who refer a successful candidate receive a $1,000 bonus after the new hire completes 90 days. Health coverage starts on the first day of the month following your start date. Personal use of company vehicles is forbidden."
  },
  {
    "id": "b",
    "title": "Camp packing list",
    "content": "- Sleeping bag rated to 20°F\n- Two pairs of wool socks\n- Headlamp with extra batteries\n- Water bottle (1 liter)\nCheck-in opens at 2 pm on Saturday, July 11. Leave phones and tablets at home. Buses return on Friday, July 17, arriving around 4:15 pm."
  },
  {
    "id": "c",
    "title": "Clinic FAQ",
    "content": "The clinic accepts walk-ins on weekday mornings. Dr. Chen sees children under 12; Dr. Alvarez sees adults. Flu shots cost $35 without insurance. Lab results are usually ready in 3 business days, and we will phone you if anything needs follow-up. We do not prescribe controlled substances by telephone."
  }
];

const STATEMENTS_2 = [
  ["Office hours run from 8:30 a.m. to 5 p.m., Monday through Friday.", "supported"],
  ["You may work remotely up to 3 days a week if your team lead approves.", "supported"],
  ["Submit expense reports within thirty days of the purchase.", "supported"],
  ["Receipts are required for purchases over $25.", "supported"],
  ["You get a $1,000 referral bonus once the new hire completes 90 days.", "supported"],
  ["You are not allowed to use company vehicles for personal trips.", "supported"],
  ["Pack two pairs of wool socks.", "supported"],
  ["Bring a headlamp and extra batteries.", "supported"],
  ["Check-in opens Saturday, July 11 at 2 pm.", "supported"],
  ["The buses get back on Friday, July 17 at about 4:15 pm.", "supported"],
  ["Walk-ins are accepted on weekday mornings.", "supported"],
  ["Children under 12 are seen by Dr. Chen.", "supported"],
  ["A flu shot is $35 if you don't have insurance.", "supported"],
  ["Lab results usually take 3 business days.", "supported"],
  ["Controlled substances are not prescribed by telephone.", "supported"],
  ["Remote work is available up to four days a week.", "differs"],
  ["Expense reports must be submitted within 60 days of purchase.", "differs"],
  ["The referral bonus is $2,000 after the new hire completes 90 days.", "differs"],
  ["Personal use of company vehicles is allowed.", "differs"],
  ["Bring a sleeping bag rated to 40°F.", "differs"],
  ["Check-in opens at 10 am on Saturday, July 11.", "differs"],
  ["Buses return on Sunday, July 19.", "differs"],
  ["Dr. Patel sees children under 12.", "differs"],
  ["Flu shots cost $45 without insurance.", "differs"],
  ["The clinic does not accept walk-ins on weekday mornings.", "differs"],
  ["Office hours are 9 am to 5 pm, Monday through Friday.", "differs"],
  ["The office has a free cafeteria on the third floor.", "unsupported"],
  ["Campers should bring $40 in spending money.", "unsupported"],
  ["The clinic offers physical therapy and dental cleanings.", "unsupported"],
  ["Employees accrue sick leave at one hour per pay period.", "unsupported"],
  ["Parents can visit on Wednesday evening for the talent show.", "unsupported"],
];

for (const [docs, statements] of [[DOCS_1, STATEMENTS_1], [DOCS_2, STATEMENTS_2]]) {
  test(`labels ${statements.length} statements about ${docs.length} documents`, () => {
    const wrong = statements
      .map(([text, want]) => ({ text, want, got: checkAnswer(text, docs).claims[0]?.status }))
      .filter((r) => r.got !== r.want);
    assert.deepEqual(wrong, []);
  });
}
