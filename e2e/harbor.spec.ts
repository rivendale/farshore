import { expect, test } from "./fixtures";

for (const viewport of [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
]) {
  test(`harbor fits at ${viewport.width} with a saved colony`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const start = page.getByRole("button", { name: "New Game" });
    await start.click();
    await page.getByRole("button", { name: /Spain/ }).click();
    await expect(page.locator("header")).toBeVisible();
    await page.reload();
    const resume = page.getByRole("button", { name: "Continue" });
    await expect(resume).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const target of [start, resume, ...(await page.locator(".harbor a").all())]) {
      await expect(target).toBeInViewport({ ratio: 1 });
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator(".harbor a")).toHaveText(["Privacy", "Terms", "Contact"]);
    const gleam = page.locator(".water-gleam");
    await expect(gleam).toBeVisible();
    expect(await gleam.evaluate((el) => getComputedStyle(el, "::before").animationName)).toBe(
      "none",
    );
    await resume.click();
    await expect(page.locator("header")).toBeVisible();
  });
}

test("blur and pause stop a held camera key", async ({ page }) => {
  await page.goto("/?shot=island&seed=1");
  const canvas = page.locator('canvas[data-ground="ready"]');
  await expect(canvas).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const position = () => canvas.evaluate((el) => el.getBoundingClientRect().x);
  for (const stop of ["blur", "pause"]) {
    const before = await position();
    await page.keyboard.down("ArrowRight");
    await expect.poll(position).toBeLessThan(before - 2);
    if (stop === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    else await page.keyboard.press("p");
    // Let any pre-stop React commit flush via a macrotask + two rAFs before reading `after`.
    await page.evaluate(
      () => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 50)),
    );
    const after = await position();
    await page.keyboard.down("ArrowRight"); // auto-repeat must not restart movement
    await page.waitForTimeout(120);
    expect(await position()).toBe(after);
    await page.keyboard.up("ArrowRight");
  }
});
