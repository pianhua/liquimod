import { expect, test, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });

async function manage(page: Page, section?: string) {
  await button(page, "仓库管理").click();
  const dialog = page.getByRole("dialog", { name: "仓库管理" });
  if (section) await button(dialog, section).click();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  return dialog;
}

async function fit(page: Page) {
  expect(await page.locator(".lm-management,.mg-body,.mg-toolbar,.mg-scroll,.mg-row,.mg-foot,.filter-panel")
    .evaluateAll((els) => els.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]))).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
});
test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test("合集与外观可交叉筛选，解散不会影响条目和启停", async ({ page }) => {
  const d = await manage(page);
  await button(d, "新建合集").click();
  await d.getByLabel("合集名称").fill("日常分享");
  await d.getByLabel("选择 Summer Skin").check();
  await d.getByLabel("选择 Battle FX+").check();
  await fit(page);
  await button(d, "保存合集").click();
  await expect(d.getByText("2 个 Mod · 1 已启用")).toBeVisible();
  await button(d, "外观分区").click();
  await button(d, "新建分区").click();
  await d.getByLabel("分区名称").fill("原装");
  await d.getByLabel("选择 Battle FX+").check();
  await button(d, "保存分区").click();
  await expect(d.getByText("已保存「原装」")).toBeVisible();
  await button(d, "关闭仓库管理").click();
  await button(page, /^黄泉 ·/).click();
  await button(page, "标签筛选").click();
  await page.getByLabel("Mod 合集筛选").selectOption({ label: "日常分享" });
  await page.getByLabel("外观分区筛选").selectOption({ label: "原装" });
  await fit(page);
  await button(page, "查看 1 项").click();
  await expect(page.getByRole("listitem")).toHaveAccessibleName("Battle FX+");
  await manage(page, "外观分区");
  await button(d, "解散 原装").click();
  await button(d, "确认解散").click();
  await expect(d.getByText(/已解散分区/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listitem")).toHaveCount(2);
  await expect(button(page, "仓库管理")).toBeFocused();
});

test("卸载进入回收站，恢复后保持停用，永久删除需核对名称", async ({ page }) => {
  await button(page, /^黄泉 ·/).click();
  const rows = page.getByRole("listitem");
  const uninstall = async (name: string) => {
    const row = page.getByRole("listitem", { name, exact: true });
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: /卸载此 Mod/ }).click();
    const d = page.getByRole("dialog");
    await expect(d).toContainText("回收站");
    await button(d, "确认卸载").click();
    await expect(row).toBeHidden();
  };
  await uninstall("Summer Skin");
  const d = await manage(page, "回收站");
  await fit(page);
  await button(d, "永久删除 Summer Skin").click();
  const purge = button(d, "永久删除");
  await expect(purge).toBeDisabled();
  await d.getByLabel("输入完整的 Mod 名称确认").fill("Summer");
  await expect(purge).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(d, "恢复 Summer Skin").click();
  await expect(d.getByText(/已恢复.*当前未启用/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(2);
  await uninstall("Summer Skin");
  await manage(page, "回收站");
  await button(d, "永久删除 Summer Skin").click();
  await d.getByLabel("输入完整的 Mod 名称确认").fill("Summer Skin");
  await purge.click();
  await expect(d.getByText("回收站为空")).toBeVisible();
  await expect(d.getByText(/已永久删除/)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test("仓库管理可访问性和键盘返回 · " + theme, async ({ page }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.reload();
    await page.addScriptTag({ content: axe.source });
    await page.keyboard.press("Control+k");
    const cmd = page.getByRole("dialog", { name: "全局搜索" });
    await cmd.locator("input").first().fill("回收站");
    await page.keyboard.press("Enter");
    const d = page.getByRole("dialog", { name: "仓库管理" });
    await expect(d.getByText("回收站为空")).toBeVisible();
    await audit(page, "回收站");
    await button(d, "Mod 合集").click();
    await button(d, "新建合集").click();
    await d.getByLabel("选择 Summer Skin").check();
    await audit(page, "合集编辑");
    await page.keyboard.press("Escape");
    await expect(button(d, "新建合集")).toBeFocused();
    await fit(page);
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
  });
}
