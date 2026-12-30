import { expect, test, type Page } from "@playwright/test";

async function preferences(page: Page) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "通用偏好" }).click();
  const group = page.getByRole("group", { name: "视觉风格" });
  return {
    classic: group.getByRole("button", { name: "经典" }),
    glass: group.getByRole("button", { name: /液态玻璃.*实验性/ }),
  };
}

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test("经典为默认，风格与明暗独立保存，打开的小窗同步且保留筛选", async ({ page, context }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator(".lm-character").first()).toBeVisible();
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-appearance", "classic");
  await expect(html).toHaveAttribute("data-theme-choice", "auto");

  const quick = await context.newPage();
  await quick.setViewportSize({ width: 398, height: 564 });
  await quick.goto("/quick");
  const search = quick.getByRole("searchbox");
  await search.fill("黄泉");
  const quickHtml = quick.locator("html");
  await expect(quickHtml).toHaveAttribute("data-appearance", "classic");

  const { classic, glass } = await preferences(page);
  await expect(classic).toHaveAttribute("aria-pressed", "true");
  await glass.press("Enter");
  await expect(glass).toBeFocused();
  await expect(glass).toHaveAttribute("aria-pressed", "true");
  await expect(html).toHaveAttribute("data-appearance", "glass");
  await expect(quickHtml).toHaveAttribute("data-appearance", "glass");
  await expect(html).toHaveAttribute("data-theme-choice", "auto");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(html).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "切换明暗主题" }).click();
  await expect(html).toHaveAttribute("data-theme-choice", "dark");
  await expect(quickHtml).toHaveAttribute("data-theme-choice", "dark");

  await page.reload();
  await expect(page.locator(".lm-character").first()).toBeVisible();
  await expect(html).toHaveAttribute("data-appearance", "glass");
  await expect(html).toHaveAttribute("data-theme-choice", "dark");
  await preferences(page);
  await expect(glass).toHaveAttribute("aria-pressed", "true");
  await classic.click();
  await expect(quickHtml).toHaveAttribute("data-appearance", "classic");
  await expect(quickHtml).toHaveAttribute("data-theme", "dark");
  await expect(search).toHaveValue("黄泉");
  expect(await quick.pageErrors()).toEqual([]);
  await page.reload();
  await expect(page.locator(".lm-character").first()).toBeVisible();
  await expect(html).toHaveAttribute("data-appearance", "classic");
  await expect(html).toHaveAttribute("data-theme-choice", "dark");
});

test("反复切换只在液态玻璃下跟随指针，切回经典立即清理反光与背景", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const { classic, glass } = await preferences(page);
  const lit = page.locator('[style*="--lm-point"]');
  const tools = page.locator(".lm-utilities");
  const background = () => page.locator(".lm-app").evaluate((el) => getComputedStyle(el, "::after").content);
  const original = await background();
  await tools.hover();
  await expect(lit).toHaveCount(0);
  for (let i = 0; i < 3; i++) {
    await glass.press("Space");
    await expect(glass).toHaveAttribute("aria-pressed", "true");
    await expect.poll(background).not.toBe(original);
    await tools.hover({ position: { x: 50 + i, y: 15 } });
    await expect(lit).toHaveCount(1);
    await classic.press("Space");
    await expect(classic).toHaveAttribute("aria-pressed", "true");
    await expect.poll(background).toBe(original);
    await expect(lit).toHaveCount(0);
    await tools.hover({ position: { x: 65 + i, y: 14 } });
    await expect(lit).toHaveCount(0);
  }
  await expect(classic).toBeFocused();
});

test("未知风格回退经典，搜索可以直达选择器，最小窗口的边线与缩略图相齐", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => {
    localStorage.setItem("liquimod_appearance", "future");
    localStorage.setItem("liquimod_theme", "light");
  });
  await page.goto("/");
  await expect(page.locator(".lm-character").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "classic");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "全局搜索" }).fill("液态玻璃");
  await page.getByRole("option", { name: /通用偏好/ }).click();
  const group = page.getByRole("group", { name: "视觉风格" });
  await expect(group).toBeInViewport({ ratio: 1 });
  const modes = page.getByRole("group", { name: "界面主题" });
  for (const label of [/液态玻璃/, /经典/]) {
    await group.getByRole("button", { name: label }).click();
    await expect(group.getByRole("button", { name: label })).toHaveAttribute("aria-pressed", "true");
    const [a, b] = await Promise.all([
      group.boundingBox(), modes.getByRole("button", { name: "暗色" }).boundingBox(),
    ]);
    expect(b!.y - a!.y - a!.height).toBe(12);
    expect(Math.abs(a!.x + a!.width - b!.x - b!.width)).toBeLessThanOrEqual(1);
    await expect(modes.getByRole("button", { name: "亮色" })).toHaveAttribute("aria-pressed", "true");
  }
});
