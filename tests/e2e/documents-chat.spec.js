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
