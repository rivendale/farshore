import { expect, test } from "./fixtures";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`a party leaves and comes home at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?shot=island&seed=1");
    await expect(page.locator('canvas[data-ground="ready"]')).toBeVisible();
    await page.getByRole("button", { name: "Explore" }).click();
    const send = page.getByRole("button", { name: "Send the party" });
    await expect(send).toBeInViewport({ ratio: 1 });
    await send.click();
    await expect(page.getByText("Back in 6 days.")).toBeVisible();
    await page.getByRole("button", { name: "Faster", exact: true }).click();
    const honor = page.getByRole("button", { name: /Leave it standing/ });
    await expect(honor).toBeVisible();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await honor.click();
    await expect(page.getByText("left standing", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Every plot and beach on Haven Isle has been walked."),
    ).toBeVisible();
  });
}

test("keys switch views and walk the ports on a wide chart", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?shot=island&seed=1");
  await expect(page.locator('canvas[data-ground="ready"]')).toBeVisible();
  await page.keyboard.press("2");
  await expect(page.getByAltText("Nautical chart of the archipelago")).toBeVisible();
  // The rail is open without a tap, and follows the arrow keys.
  const chosen = page.locator('section [aria-pressed="true"]');
  await expect(chosen).toHaveText("Uncharted (Kaneska)");
  await page.keyboard.press("ArrowRight");
  await expect(chosen).toHaveText("Uncharted (Iron Cape)");
  await page.keyboard.press("4");
  await expect(page.getByRole("heading", { name: "The Crown supply ship" })).toBeVisible();
});
