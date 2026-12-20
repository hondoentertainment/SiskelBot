import { test, expect } from "@playwright/test";

async function openChat(page) {
  await page.addInitScript(() => {
    try { localStorage.setItem("siskelbot-onboarding-v3-done", "1"); } catch (_) {}
  });
  await page.goto("/");
}

test.describe("Client UI", () => {
  test("loads the main page with expected title", async ({ page }) => {
    await openChat(page);
    await expect(page).toHaveTitle(/Siskel Bot/);
  });

  test("has a chat container", async ({ page }) => {
    await openChat(page);
    await expect(page.locator("#chat-empty")).toBeVisible();
    await expect(page.locator("#chat-container")).toBeAttached();
  });

  test("has a message input and send button", async ({ page }) => {
    await openChat(page);
    const prompt = page.locator("#prompt");
    await expect(prompt).toBeVisible();
    await expect(prompt).toHaveAttribute("placeholder", /ask anything/i);

    const sendBtn = page.locator("#send");
    await expect(sendBtn).toBeVisible();
    await expect(sendBtn).toHaveText(/send/i);
  });

  test("has a settings toggle", async ({ page }) => {
    await openChat(page);
    const settings = page.locator("#settings-toggle");
    await expect(settings).toBeAttached();
  });

  test("settings panel expands on click", async ({ page }) => {
    await openChat(page);
    const settingsToggle = page.locator("#settings-toggle summary");
    await settingsToggle.click();
    const settingsPanel = page.locator("#settings-panel");
    await expect(settingsPanel).toBeVisible();
  });
});
