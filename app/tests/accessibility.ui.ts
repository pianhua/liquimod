import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

async function audit(page: Page, view: string) {
  await page.mouse.move(0, 0);
  const issues = await page.evaluate(async () => {
    await document.fonts.ready;
    const runtime = (window as Window & { axe?: typeof axe }).axe;
    if (!runtime) throw new Error("未加载无障碍检查脚本");
    const result = await runtime.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
    });
    return result.violations.map(({ id, nodes }) => ({
      id,
      elements: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    }));
  });
  expect.soft(issues, view).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test(`自动无障碍检查 · ${theme}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/");
    expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const firstCard = page.locator(".lm-cardbody").first();
    await expect(firstCard).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.addScriptTag({ content: axe.source });
    await audit(page, "角色库");
    await button("预设").click();
    await expect(button("预览预设 截图模式")).toBeVisible();
    await audit(page, "预设菜单");
    await button("预览预设 截图模式").click();
    await expect(button("将启用 2")).toBeVisible();
    await audit(page, "预设差异");
    await button("返回预设").click();
    await expect(button("预览预设 截图模式")).toBeFocused();
    await page.keyboard.press("Escape");
    await button("紧凑视图").click();
    await audit(page, "紧凑视图");
    await firstCard.click();
    const preview = button("预览 preview.png");
    await expect(preview).toBeVisible();
    await audit(page, "Mod 详情");
    await button("未启用").click();
    await audit(page, "筛选外的启用项");
    await button("筛选外 1 项已启用，清除筛选并定位").click();
    await audit(page, "定位已启用 Mod");
    const list = page.getByRole("region", { name: "Mod 列表" });
    await list.press("Control+a");
    const bar = page.getByRole("toolbar", { name: "批量操作栏" });
    await expect(bar).toBeVisible();
    await audit(page, "批量操作");
    await bar.getByRole("button", { name: "分类" }).click();
    await expect(page.getByRole("menu", { name: "批量移动到分类" })).toBeVisible();
    await audit(page, "批量分类菜单");
    await page.keyboard.press("Escape");
    await bar.getByRole("button", { name: "卸载" }).click();
    await expect(page.getByRole("dialog", { name: "批量卸载 Mod" })).toBeVisible();
    await audit(page, "批量确认");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await bar.getByRole("button", { name: /取消选择/ }).click();
    await preview.click();
    await expect(page.getByRole("dialog", { name: "图片预览" })).toBeVisible();
    await audit(page, "图片预览");
    await page.keyboard.press("Escape");

    await button("卡片网格视图").click();
    await expect(page.locator(".lm-gallery")).toBeVisible();
    await audit(page, "Mod 网格");
    await page.getByRole("listitem").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: /重新分配角色/ }).click();
    await expect(page.getByRole("textbox", { name: "搜索角色" })).toBeFocused();
    await audit(page, "重新分配角色");
    await page.keyboard.press("Escape");

    await button("设置").click();
    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(7);
    for (const tab of await tabs.all()) {
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      if ((await tab.innerText()).trim() === "通用偏好") {
        await page.getByText("常用快捷键", { exact: true }).click();
      }
      await audit(page, await tab.innerText());
    }
    await button("诊断中心").click();
    for (const section of ["运行环境", "Mod 部署", "冲突检查"]) {
      await button(section).click();
      await audit(page, section);
    }

    await button("全局搜索 Ctrl K").click();
    await expect(page.getByRole("combobox", { name: "全局搜索" })).toBeFocused();
    await audit(page, "全局搜索");
    await page.keyboard.press("Escape");
    await button("设置").click();
    await page.getByRole("tab", { name: "游戏配置" }).click();
    await page.getByRole("button", { name: /^切换游戏，当前/ }).click();
    await page.getByRole("menuitemradio", { name: /原神/ }).click();
    await button("切换游戏").click();
    await expect(button("风之翼")).toBeVisible();
    await page.getByRole("button", { name: /^武器(?: \d+ 个 Mod)?$/ }).click();
    await expect(page.getByRole("button", { name: /^护摩之杖/ })).toBeVisible();
    await audit(page, "武器库");
    await button("卡片视图").click();
    await audit(page, "武器卡片");
  });
}
