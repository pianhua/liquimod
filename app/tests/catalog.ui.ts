import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

async function switchTo(page: Page, game: string) {
  await button(page, "设置").click();
  await button(page, /^切换游戏，当前/).click();
  await page.getByRole("menuitemradio", { name: new RegExp(game) }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: "切换游戏", exact: true }).click();
  await expect(button(page, new RegExp("^切换游戏，当前.*" + game))).toBeVisible();
}

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test("跨游戏查找资源，回到原仓库恢复内容且不保留筛选", async ({ page }) => {
  await page.goto("/");
  await switchTo(page, "绝区零");
  await expect(page.getByRole("tab", { name: "运行组件" })).toHaveCount(0);
  await expect(button(page, /启动游戏|热重载/)).toHaveCount(0);
  await button(page, "角色").click();
  await button(page, "电").click();
  await expect(button(page, /^妮可 Nicole/)).toHaveCount(0);
  await page.getByRole("searchbox").fill("Anby");
  await button(page, /^安比 Anby/).click();
  await expect(button(page, "配置目录")).toHaveCount(0);
  await expect(button(page, "导入 Mod").first()).toBeVisible();
  await switchTo(page, "鸣潮");
  await button(page, "角色").click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(button(page, /^秧秧 Yangyang/)).toBeVisible();
  await expect(button(page, /^安比 Anby/)).toHaveCount(0);
  await switchTo(page, "星穹铁道");
  await expect(page.getByRole("tab", { name: "运行组件" })).toBeVisible();
  await button(page, "角色").click();
  await button(page, /^流萤/).first().click();
  await expect(page.getByText("Summer Skin", { exact: true }).first()).toBeVisible();
});

test("资源清单可独立保存，取消删除和确认删除", async ({ page }) => {
  await page.goto("/");
  await switchTo(page, "鸣潮");
  await button(page, "角色").click();
  await button(page, "预设清单").click();
  await expect(button(page, /全部停用/)).toHaveCount(0);
  await button(page, "新建预设").click();
  await page.getByLabel("预设名称").fill("搭配清单");
  await button(page, "保存预设").click();
  await expect(button(page, /预览预设/)).toHaveCount(0);
  const remove = button(page, "删除预设 搭配清单");
  await remove.click();
  await expect(button(page, "取消")).toBeFocused();
  await page.keyboard.press("Escape");
  await remove.click();
  await button(page, "确认删除预设").click();
  await expect(remove).toHaveCount(0);
  await expect(page.getByText("暂无预设")).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test("资源库在最小窗口和紧凑视图不溢出 · " + theme, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/");
    await page.addScriptTag({ content: axe.source });
    await switchTo(page, "绝区零");
    await audit(page, "游戏档案");
    await button(page, "角色").click();
    const cards = page.locator(".lm-catalog-entry");
    await expect(cards.first()).toBeVisible();
    for (const compact of [false, true]) {
      if (compact) await button(page, "紧凑视图").click();
      expect(await page.locator(".lm-library-filters, .lm-catalog, .lm-catalog-entry").evaluateAll(
        (nodes) => nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).length,
      )).toBe(0);
      const row = await cards.evaluateAll((nodes) => nodes.slice(0, 2).map((n) => n.getBoundingClientRect().top));
      expect(row[0]).toBe(row[1]);
    }
    await audit(page, "角色资源库");
  });
}
