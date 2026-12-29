import { expect, test, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const manage = async (page: Page, name: string) => {
  await button(page, "仓库管理").click();
  const d = page.getByRole("dialog", { name: "仓库管理" });
  await button(d, name).click();
  return d;
};
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
});
test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test("只在确认后移动明确归属的托管条目，散落文件独立列出", async ({ page }) => {
  const d = await manage(page, "智能整理");
  await button(d, "分析仓库").click();
  await button(d, "需核对 1").click();
  await expect(d.getByText("mods/readme.txt")).toBeVisible();
  await button(d, "归属建议 1").click();
  await expect(button(d, "核对移动")).toBeDisabled();
  await d.getByLabel("整理 Battle FX+").check();
  await button(d, "核对移动").click();
  await page.keyboard.press("Escape");
  await expect(d.getByLabel("整理 Battle FX+")).toBeChecked();
  await button(d, "核对移动").click();
  await button(d, "确认移动").click();
  await expect(d.getByText("已移动 1 项")).toBeVisible();
  await button(d, "重新分析").click();
  await expect(button(d, "归属建议 0")).toBeVisible();
  await expect(button(d, "需核对 1")).toBeVisible();
});

test("预设文件导出与跨库人工匹配，保存后不自动应用", async ({ page }) => {
  const d = await manage(page, "预设管理");
  const download = page.waitForEvent("download");
  await button(d, "导出预设 日常出战").click();
  const stream = await (await download).createReadStream();
  let text = "";
  for await (const block of stream) text += block.toString();
  const document = JSON.parse(text);
  expect(document.mods).toEqual([{ name: "Summer Skin", character: "Firefly" }]);
  const input = d.locator("input[type=file]");
  const upload = (content: unknown) => input.evaluate((el: HTMLInputElement, json: string) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([json], "test.json", { type: "application/json" }));
    el.files = transfer.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, JSON.stringify(content));
  await upload({ ...document, game: "genshin" });
  await expect(d.getByRole("alert")).toContainText("其他游戏");
  await upload({ ...document, mods: [...document.mods, { name: "foreign", character: "Unknown", id: 2 }] });
  await expect(d.getByText("未找到")).toBeVisible();
  await expect(button(d, "继续编辑")).toBeDisabled();
  await button(d, "只看待处理 1").click();
  await button(d, "指定").click();
  await button(d, /Battle FX/).click();
  await button(d, "继续编辑").click();
  await expect(button(d, "保存预设")).toBeDisabled();
  await d.getByLabel("预设名称").fill("导入后");
  await d.getByLabel("预设备注").fill("拍照用");
  await button(d, "保存预设").click();
  await expect(d.getByText("2 个 Mod · 拍照用")).toBeVisible();
  await expect(d.getByText("当前仓库共 1 个 Mod 已启用")).toBeVisible();
  await button(d, "编辑预设 导入后").click();
  await d.getByLabel("选择 Summer Skin").uncheck();
  await button(d, "保存预设").click();
  await button(d, "预览预设 导入后").click();
  await expect(d.getByText(/将启用 1 项 · 停用 1 项/)).toBeVisible();
});

test("全部停用提供全库差异和恢复快照", async ({ page }) => {
  const d = await manage(page, "预设管理");
  await button(d, "全部停用…").click();
  await expect(d.getByText(/将启用 0 项 · 停用 1 项/)).toBeVisible();
  await expect(d.getByRole("checkbox")).toBeChecked();
  await button(d, "确认全部停用").click();
  await expect(d.getByText("当前仓库共 0 个 Mod 已启用")).toBeVisible();
  await button(d, /^预览预设 停用前/).click();
  await button(d, "确认应用").click();
  await expect(d.getByText("当前仓库共 1 个 Mod 已启用")).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test("整理和预设布局及可访问性 · " + theme, async ({ page }) => {
    test.setTimeout(60000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.reload();
    await page.addScriptTag({ content: axe.source });
    const d = await manage(page, "智能整理");
    await button(d, "分析仓库").click();
    await d.getByLabel("整理 Battle FX+").check();
    await audit(page, "智能整理");
    const columns = await d.evaluate((node) => {
      const x = (selector: string) => Array.from(node.querySelectorAll(selector), (el) => el.getBoundingClientRect().left);
      return [x(".mg-head > span"), x(".mg-row > span")];
    });
    expect(columns[0]).toEqual(columns[1]);
    await button(d, "预设管理").click();
    await expect(button(d, "新建预设")).toBeEnabled();
    await audit(page, "预设管理");
    await button(d, "新建预设").click();
    await audit(page, "编辑预设");
    const picker = d.locator(".mg-toolbar").filter({ has: page.getByRole("searchbox", { name: "搜索可选 Mod" }) });
    const top = await picker.locator("input, button").evaluateAll((items) =>
      items.map((el) => el.getBoundingClientRect().top));
    expect(top.length).toBe(3);
    expect(Math.max(...top) - Math.min(...top)).toBeLessThanOrEqual(1);
    expect(await d.locator(".mg-scroll,.mg-body,.mg-toolbar,.mg-foot").evaluateAll((els) =>
      els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className))).toEqual([]);
  });
}
