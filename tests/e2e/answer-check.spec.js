import { test, expect } from "@playwright/test";

// A service worker's requests would bypass page.route.
test.use({ serviceWorkers: "block" });

const reply = (text) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;

const GUIDE = "The gallery opens at 10am every day.\n\nTours of the sculpture hall leave at 2pm and cost $12 per visitor.\n\nFood is not allowed in the gallery.";

async function ask(page, answer) {
  await page.route("**/v1/chat/completions", (route) => route.fulfill({ contentType: "text/event-stream", body: reply(answer) }));
  await page.goto("/");
  await page.click("#knowledge-toggle > summary");
  await page.setInputFiles("#knowledge-file", { name: "Gallery guide.md", mimeType: "text/markdown", buffer: Buffer.from(GUIDE) });
  await expect(page.locator("#notice-text")).toContainText("Saved");
  await page.fill("#prompt", "What should gallery visitors know about tours?");
  await page.press("#prompt", "Enter");
}

const FACT = "The gallery opens at 10am every day.";

/** The same page without the upload, because indexing is rate limited. */
async function askWithSavedResult(page) {
  const source = { id: "g", title: "Gallery guide", start: 0, end: FACT.length, quote: FACT };
  const claims = [{ start: 0, end: FACT.length, text: FACT, status: "supported", source }];
  await page.route("**/api/knowledge/search?**", (route) => route.fulfill({ json: { snippets: [{ id: "g", title: "Gallery guide", snippet: FACT }] } }));
  await page.route("**/api/knowledge/check-answer", (route) => route.fulfill({ json: { claims, counts: { supported: 1, differs: 0, unsupported: 0 } } }));
  await page.route("**/v1/chat/completions", (route) => route.fulfill({ contentType: "text/event-stream", body: reply(FACT) }));
  await page.goto("/");
  await page.fill("#prompt", "When does the gallery open?");
  await page.press("#prompt", "Enter");
}

test("each statement is marked and opens the document at the passage", async ({ page }) => {
  await ask(page, "- Tours leave at **2pm** and cost $12 per visitor [Gallery guide].\n- Sculpture hall tours cost $15 per visitor.\n- A cloakroom is available beside the elevator.");
  const message = page.locator(".message.assistant");
  await expect(message.locator(".answer-check summary")).toHaveText(
    "Checked against your documents: 1 statement matches, 1 differs, 1 has no matching text");
  await expect(message.locator("li .claim-mark")).toHaveCount(3);
  await expect(message.locator(".message-content li").nth(1).locator(".claim-differs")).toBeVisible();

  await message.locator(".claim-mark.claim-supported").click();
  const viewer = page.locator("#document-viewer");
  await expect(viewer.locator("h2")).toHaveText("Gallery guide");
  await expect(viewer.locator("mark")).toHaveText("Tours of the sculpture hall leave at 2pm and cost $12 per visitor.");
  await expect(viewer).toContainText("Food is not allowed");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);

  await message.locator(".claim-mark.claim-differs").click();
  await expect(viewer).toContainText("The closest passage has a different number.");
  await viewer.getByRole("button", { name: "Close" }).click();

  await message.locator(".claim-mark.claim-unsupported").click();
  await expect(message.locator(".answer-check ol")).toBeVisible();
});

test("marks survive a reload and are never sent to the model", async ({ page }) => {
  await askWithSavedResult(page);
  await expect(page.locator(".claim-mark")).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => JSON.stringify(localStorage).includes("check"))).toBe(true);
  await page.reload();
  await expect(page.locator(".message.assistant .claim-mark")).toHaveCount(1);

  const [request] = await Promise.all([
    page.waitForRequest("**/v1/chat/completions"),
    page.fill("#prompt", "Is food allowed in the gallery?").then(() => page.press("#prompt", "Enter")),
  ]);
  for (const m of request.postDataJSON().messages) expect(Object.keys(m).sort()).toEqual(["content", "role"]);
});

test("the passage is still shown when the document is gone", async ({ page }) => {
  await askWithSavedResult(page);
  await page.route("**/api/knowledge/documents/**", (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
  await page.locator(".claim-mark").click();
  await expect(page.locator("#document-viewer")).toContainText("removed or replaced");
  await expect(page.locator("#document-viewer mark")).toHaveText(FACT);
});

test("a check that finishes after the chat or workspace changed keeps its own", async ({ page }) => {
  await askWithSavedResult(page);
  await expect(page.locator(".claim-mark")).toHaveCount(1);

  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.unroute("**/api/knowledge/check-answer");
  await page.route("**/api/knowledge/check-answer", async (route) => {
    await held;
    const claims = [{ start: 0, end: FACT.length, text: FACT, status: "unsupported" }];
    await route.fulfill({ json: { claims, counts: { supported: 0, differs: 0, unsupported: 1 } } });
  });
  await page.route("**/v1/chat/completions", async (route) => {
    await page.evaluate(() => {
      const select = document.getElementById("workspace-select");
      select.add(new Option("Other", "other"));
      select.value = "other";
    });
    await route.fulfill({ contentType: "text/event-stream", body: reply(FACT) });
  });
  const checking = page.waitForRequest("**/api/knowledge/check-answer");
  await page.fill("#prompt", "Does the gallery open every day?");
  await page.press("#prompt", "Enter");
  expect((await checking).postDataJSON().workspace).toBe("default");

  await page.evaluate(() => {
    window.saveConversations([{ id: "other", messages: [{ role: "user", content: "Hi" }] }]);
    window.switchToConversation("other");
  });
  await expect(page.locator(".message.assistant")).toHaveCount(0);
  release();
  const savedCheck = () => page.evaluate(() => window.loadConversations().find((c) => c.id !== "other").messages.at(-1).check?.workspace);
  await expect.poll(savedCheck).toBe("default");

  await page.evaluate(() => window.switchToConversation(window.loadConversations().find((c) => c.id !== "other").id));
  await expect(page.locator(".message.assistant").last().locator(".claim-mark.claim-unsupported")).toHaveCount(1);
});

test("marks stay when the check finishes before the last streamed frame is drawn", async ({ page }) => {
  await page.addInitScript(() => {
    window.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 300);
  });
  await askWithSavedResult(page);
  await expect(page.locator(".answer-check")).toHaveCount(1);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  await expect(page.locator(".claim-mark")).toHaveCount(1);
});
