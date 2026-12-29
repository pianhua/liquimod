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
  await expect(page.getByRole("tab", { name: "运行组件" })).toBeVisible();
  await expect(button(page, "模组启动")).toBeEnabled();
  await expect(page.getByText(/ZenlessZoneZero_Data/)).toBeVisible();
  await expect(button(page, /热重载/)).toHaveCount(0);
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

for (const [game, core, version, other, otherCore] of [
  ["绝区零", "ZZMI", "1.5.3", "鸣潮", "WWMI"],
  ["鸣潮", "WWMI", "1.2.2", "绝区零", "ZZMI"],
]) {
  test(game + "可取消或确认安装，组件和图鉴版本只属于当前游戏", async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto("/");
    await switchTo(page, game);
    const tab = (name: string) => page.getByRole("tab", { name, exact: true }).click();
    const row = (pkg: string) => page.getByRole("article", { name: pkg + " 组件", exact: true });
    await tab("运行组件");
    await expect(row("XXMI")).toContainText("文件齐全");
    await expect(row(core)).toContainText("未安装");
    await expect(row(otherCore)).toHaveCount(0);
    const install = button(page, "安装 " + core);
    await install.click();
    await expect(page.getByRole("dialog")).toContainText("安装 " + core + " v" + version);
    await page.keyboard.press("Escape");
    await expect(row(core)).toContainText("未安装");
    await install.click();
    await button(page, "确认下载安装").click();
    await expect(row(core)).toContainText("文件齐全");
    await expect(row(core)).toContainText("本地版本 " + version);
    await expect(install).toHaveCount(0);
    await tab("连接与数据");
    await button(page, "检查数据更新").click();
    await button(page, "同步" + game + "数据").click();
    await expect(page.getByText(game + "图鉴已同步", { exact: false })).toBeVisible();
    await tab("游戏配置");
    await switchTo(page, other);
    await tab("运行组件");
    await expect(row(otherCore)).toContainText("未安装");
    await expect(row(core)).toHaveCount(0);
    await tab("连接与数据");
    await button(page, "检查数据更新").click();
    await expect(button(page, "同步" + other + "数据")).toBeVisible();
    await tab("游戏配置");
    await switchTo(page, game);
    await tab("运行组件");
    await expect(row(core)).toContainText("本地版本 " + version);
    await tab("连接与数据");
    await button(page, "检查数据更新").click();
    await expect(button(page, "重新同步数据")).toBeVisible();
  });
}

test("预设可独立保存，取消删除和确认删除", async ({ page }) => {
  await page.goto("/");
  await switchTo(page, "鸣潮");
  await button(page, "角色").click();
  await button(page, "仓库管理").click();
  await button(page, "预设管理").click();
  await expect(button(page, /全部停用/)).toBeVisible();
  await button(page, "新建预设").click();
  await page.getByLabel("预设名称").fill("搭配清单");
  await button(page, "保存预设").click();
  await expect(button(page, "预览预设 搭配清单")).toBeVisible();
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
