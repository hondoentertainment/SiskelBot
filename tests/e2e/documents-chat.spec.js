import { test, expect } from "@playwright/test";

const reply = (text) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;

test("a question finds the right passage and the answer shows its source", async ({ page }) => {
  let sent;
  await page.route("**/v1/chat/completions", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ contentType: "text/event-stream", body: reply("It closes at **9pm** [Parking guide].") });
  });
  await page.goto("/");
  await page.click("#knowledge-toggle > summary");
  await page.setInputFiles("#knowledge-file", [
    { name: "Parking guide.md", mimeType: "text/markdown", buffer: Buffer.from("The garage closes at 9pm on weekdays.") },
    { name: "Lunch menu.txt", mimeType: "text/plain", buffer: Buffer.from("Soup is served at noon.") },
  ]);
  await expect(page.locator("#notice-text")).toContainText("Saved 2 documents");

  await page.fill("#prompt", "When does the garage close?");
  await page.press("#prompt", "Enter");

  const sources = page.locator(".message-sources");
  await expect(sources).toContainText("Sources");
  await expect(sources.locator("summary")).toHaveText("Parking guide");
  await sources.locator("summary").click();
  await expect(sources.locator("blockquote")).toContainText("closes at 9pm");
  await expect(page.locator(".message.assistant strong")).toHaveText("9pm");

  expect(sent.messages[0].content).toContain("closes at 9pm");
  expect(sent.messages[0].content).not.toContain("Soup");
  expect(Object.keys(sent.messages.at(-1)).sort()).toEqual(["content", "role"]);
});

for (const broken of ["context", "knowledge/index"]) {
  test(`a document is kept nowhere when saving to ${broken} fails`, async ({ page }) => {
    const title = `Unsaved ${broken.replace("/", " ")}`;
    await page.route(`**/api/${broken}`, (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"Disk full"}' })
        : route.continue(),
    );
    await page.goto("/");
    await page.click("#knowledge-toggle > summary");
    await page.setInputFiles("#knowledge-file", {
      name: `${title}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from("The zebra crossing opens in March."),
    });
    await expect(page.locator("#knowledge-status")).toContainText("Disk full");
    for (const path of ["knowledge/list", "context"]) {
      const res = await page.request.get(`/api/${path}?workspace=default`);
      expect(res.ok()).toBe(true);
      const { items } = await res.json();
      expect(items.map((d) => d.title)).not.toContain(title);
    }
  });
}

test("a failed cleanup is reported", async ({ page }) => {
  const fail = (method) => (route) =>
    route.request().method() === method
      ? route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"Disk full"}' })
      : route.continue();
  await page.route("**/api/knowledge/index", fail("POST"));
  await page.route("**/api/context/*", fail("DELETE"));
  await page.goto("/");
  await page.click("#knowledge-toggle > summary");
  await page.setInputFiles("#knowledge-file", { name: "Stuck.txt", mimeType: "text/plain", buffer: Buffer.from("Hello") });
  await expect(page.locator("#knowledge-status")).toContainText("may still appear in your list");
});

test("a message queued offline stays queued until it is really sent", async ({ page, context }) => {
  let working = false;
  let sent;
  let calls = 0;
  await page.route("**/v1/chat/completions", async (route) => {
    calls++;
    sent = route.request().postDataJSON();
    if (working) await route.fulfill({ contentType: "text/event-stream", body: reply("Got it.") });
    else await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"Expired key"}' });
  });
  await page.goto("/");
  const badge = page.locator("#offline-queue-badge");

  await context.setOffline(true);
  await page.fill("#prompt", "Remember the milk");
  await page.press("#prompt", "Enter");
  await expect(badge).toHaveText("(1 queued)");

  await context.setOffline(false);
  await expect(page.locator("#notice-text")).toContainText("Expired key");
  await expect(page.locator(".message")).toHaveCount(1);
  await expect(badge).toHaveText("(1 queued)");
  expect(calls).toBe(1);

  working = true;
  await context.setOffline(true);
  await context.setOffline(false);
  await expect(page.locator(".message.assistant").last()).toContainText("Got it.");
  await expect(badge).toBeHidden();
  expect(sent.messages.filter((m) => m.role === "user")).toHaveLength(1);
});

test("a failed replay leaves no trace in a cleared chat, or in one opened meanwhile", async ({ page, context }) => {
  let release;
  await page.route("**/v1/chat/completions", async (route) => {
    await new Promise((resolve) => (release = resolve));
    await route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"Expired key"}' });
  });
  await page.goto("/");
  const queue = async (text) => {
    await context.setOffline(true);
    await page.fill("#prompt", text);
    await page.press("#prompt", "Enter");
    await expect(page.locator("#offline-queue-badge")).toHaveText("(1 queued)");
    await page.evaluate(() => window.clearHistory());
  };
  const reconnect = async () => {
    release = null;
    await context.setOffline(false);
    await expect.poll(() => typeof release).toBe("function");
  };

  await queue("Remember the milk");
  await reconnect();
  release();
  await expect(page.locator("#notice-text")).toContainText("Expired key");
  await expect(page.locator("#chat-empty")).toBeVisible();

  await context.setOffline(true);
  await reconnect();
  await page.evaluate(() => {
    window.clearHistory();
    window.addMessage("user", "From another chat");
  });
  release();
  await expect(page.locator("#send")).toBeEnabled();
  await page.evaluate(() => new Promise((done) => window.requestAnimationFrame(() => window.requestAnimationFrame(done))));
  await expect(page.locator(".message", { hasText: "From another chat" })).toBeVisible();
});
