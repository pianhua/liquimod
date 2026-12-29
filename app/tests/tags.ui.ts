import { expect, test, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const checkbox = (scope: Page | Locator, name: string) =>
  scope.getByRole("checkbox", { name, exact: true });

async function detail(page: Page, width = 1280, height = 800) {
  await page.setViewportSize({ width, height });
  await page.goto("/");
  expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
  await button(page, /^黄泉 ·/).click();
  await expect(page.getByRole("listitem")).toHaveCount(2);
}

async function filter(scope: Page | Locator) {
  const trigger = button(scope, /^标签筛选/);
  await trigger.click();
  const panel = scope.getByRole("dialog", { name: "组合筛选" });
  await expect(panel.getByLabel("搜索标签", { exact: true })).toBeFocused();
  await expect(panel).toBeInViewport({ ratio: 1 });
  return panel;
}

async function noOverflow(page: Page) {
  const exceeded = await page.locator([
    ".lm-filters", ".lm-elements", ".lm-modscroll", ".lm-batch", ".lm-inspector", ".lm-info",
    ".filter-panel", ".tag-dialog", ".lm-cmdk", ".lm-cmdk-results", ".lm-modcard", ".lm-card-actions", ".active-filters",
  ].join(",")).evaluateAll((elements) => elements.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
    .map((e) => [e.className, e.clientWidth, e.scrollWidth]));
  expect(exceeded).toEqual([]);
}

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test("多选时只提交显式增减，隐藏项有提示，混合状态可还原", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await detail(page);
  const rows = page.getByRole("listitem");
  for (const row of await rows.all()) await row.locator(".lm-choose").click({ modifiers: ["Control"] });
  await button(page, "未启用").click();
  const bar = page.getByRole("toolbar", { name: "批量操作栏" });
  await expect(bar).toContainText("含 1 项隐藏");
  const edit = button(bar, "批量编辑标签");
  await edit.click();
  const dialog = page.getByRole("dialog", { name: "批量编辑标签" });
  await expect(dialog).toContainText("含 1 项隐藏");
  const partial = checkbox(dialog, "夏日");
  await expect(partial).toHaveJSProperty("indeterminate", true);
  await partial.click();
  await expect(partial).toBeChecked();
  await partial.click();
  await expect(partial).not.toBeChecked();
  await partial.click();
  await expect(partial).toHaveJSProperty("indeterminate", true);
  await expect(button(dialog, "保存标签")).toBeDisabled();
  await checkbox(dialog, "常用").uncheck();
  const search = dialog.getByLabel("搜索或新建标签");
  await search.focus();
  const initialY = (await search.boundingBox())?.y;
  await search.fill("拍照");
  expect((await search.boundingBox())?.y).toBe(initialY);
  await search.press("Enter");
  await expect(checkbox(dialog, "拍照")).toBeChecked();
  await button(dialog, "保存标签").click();
  await expect(edit).toBeFocused();
  await expect(page.locator(".lm-toast")).toContainText("已更新 2 个 Mod 的标签");
  const [toast, toolbar] = await Promise.all([page.locator(".lm-toast").boundingBox(), bar.boundingBox()]);
  if (!toast || !toolbar) throw new Error("缺少批量工具栏或通知");
  expect(toast.y + toast.height).toBeLessThanOrEqual(toolbar.y);
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await button(page, "全部").click();
  const panel = await filter(page);
  await checkbox(panel, "拍照").check();
  await checkbox(panel, "夏日").check();
  await button(panel, "查看 1 项").click();
  await expect(rows).toHaveAccessibleName("Summer Skin");
  const [chip, preview] = await Promise.all([
    page.locator(".active-filters .chip").first().boundingBox(), page.locator(".lm-inspector .lm-art").boundingBox(),
  ]);
  if (!chip || !preview) throw new Error("缺少筛选条件或详情预览");
  expect(Math.abs(chip.y - preview.y)).toBeLessThanOrEqual(1);
  await expect(page.locator(".lm-inspector .tag-list")).toContainText("拍照");
  await expect(page.locator(".lm-inspector .tag-list")).not.toContainText("常用");
  await button(page, "移除筛选 夏日").click();
  await expect(rows).toHaveCount(2);
  const tagPositions = await page.locator(".lm-listing .tag-line").evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().left));
  expect(tagPositions).toHaveLength(2);
  expect(Math.max(...tagPositions) - Math.min(...tagPositions)).toBeLessThanOrEqual(1);
  await noOverflow(page);
});

test("搜索、全部或任一、喜爱、来源和状态相交，键盘与隐藏启用项定位可恢复", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await detail(page, 1100, 600);
  await page.getByRole("separator", { name: /调节详情面板宽度/ }).press("End");
  const rows = page.getByRole("listitem");
  const first = page.getByRole("listitem", { name: "Battle FX+" });
  await first.hover();
  await button(first, /标为喜爱/).click();
  const panel = await filter(page);
  const input = panel.getByLabel("搜索标签", { exact: true });
  const initialFooter = (await panel.locator(".panel-foot").boundingBox())?.y;
  await input.fill("不存在的标签");
  await expect(panel.getByText("未找到匹配的标签")).toBeVisible();
  await input.press("Escape");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("特效");
  expect((await panel.locator(".panel-foot").boundingBox())?.y).toBe(initialFooter);
  await input.press("Enter");
  await expect(checkbox(panel, "特效")).toBeChecked();
  await input.fill("");
  await checkbox(panel, "夏日").check();
  await expect(rows).toHaveCount(0);
  await button(panel, "满足任一").click();
  await expect(rows).toHaveCount(2);
  await checkbox(panel, "仅看喜爱").check();
  await expect(rows).toHaveAccessibleName("Battle FX+");
  await button(panel, "外部").click();
  await expect(rows).toHaveCount(0);
  await button(panel, "托管").click();
  await expect(rows).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(button(page, /^标签筛选/)).toBeFocused();
  await page.getByRole("searchbox").fill("battle");
  await button(page, "未启用").click();
  await expect(rows).toHaveCount(1);
  await noOverflow(page);
  await button(page, /筛选外 1 项已启用/).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(page.getByRole("group", { name: "生效中的筛选" })).toHaveCount(0);
  await expect(page.getByRole("listitem", { name: "Summer Skin" })).toBeFocused();
  await noOverflow(page);
});

test("全局标签搜索支持跨范围筛选，Esc 分层关闭，跳转清除旧条件", async ({ page }) => {
  await detail(page);
  await button(page, "未启用").click();
  const local = await filter(page);
  await checkbox(local, "特效").check();
  await button(local, "查看 1 项").click();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "全局搜索" });
  const query = dialog.getByRole("combobox");
  await query.fill("夏日");
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await expect(dialog.getByRole("option")).toContainText("Summer Skin");
  await query.fill("");
  await button(dialog, "Mod").click();
  let menu = await filter(dialog);
  await checkbox(menu, "常用").check();
  await checkbox(menu, "无标签").check();
  await expect(checkbox(menu, "常用")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(button(dialog, /^标签筛选/)).toBeFocused();
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await expect(dialog.getByRole("option")).toContainText("HD Textures");
  menu = await filter(dialog);
  await checkbox(menu, "常用").check();
  await expect(checkbox(menu, "无标签")).not.toBeChecked();
  await button(menu, "完成").click();
  await button(dialog, "已启用").click();
  await expect(dialog.getByRole("option")).toHaveCount(1);
  await dialog.getByRole("option").click();
  await expect(page.getByRole("searchbox")).toHaveValue("Summer Skin");
  await expect(page.getByRole("listitem")).toHaveAccessibleName("Summer Skin");
  await expect(page.getByRole("group", { name: "生效中的筛选" })).toHaveCount(0);
});

test("右键编辑支持取消，重命名不丢筛选，删除确认不影响 Mod", async ({ page }) => {
  await detail(page, 900, 600);
  const rows = page.getByRole("listitem");
  await rows.first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "编辑标签…" }).click();
  const field = page.getByLabel("搜索或新建标签");
  await field.fill("取消后不创建");
  await button(page, "新建并选中").click();
  await page.keyboard.press("Escape");
  const panel = await filter(page);
  await expect(checkbox(panel, "取消后不创建")).toHaveCount(0);
  await checkbox(panel, "特效").check();
  await button(panel, "管理标签").click();
  await field.fill("特效");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await button(page, "重命名标签 特效").click();
  const rename = page.getByLabel("新标签名");
  await rename.fill("常用");
  await expect(button(page, "保存")).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("已存在");
  await rename.fill("长".repeat(25));
  await expect(button(page, "保存")).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("24");
  const label = "长".repeat(24);
  await rename.fill(label);
  await button(page, "保存").click();
  await button(page, "完成").click();
  await expect(button(page, "移除筛选 " + label)).toBeVisible();
  await expect(rows).toHaveAccessibleName("Battle FX+");
  await noOverflow(page);
  await button(await filter(page), "管理标签").click();
  await button(page, "删除标签 " + label).click();
  await expect(page.getByRole("dialog", { name: "删除标签" })).toContainText("1 个 Mod");
  await button(page, "取消").click();
  await button(page, "删除标签 " + label).click();
  await button(page, "确认删除").click();
  await button(page, "完成").click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("group", { name: "生效中的筛选" })).toHaveCount(0);
});

test("分类卡片保留已移动 Mod 的标签，也可以只编辑筛选结果", async ({ page }) => {
  await detail(page, 1100, 600);
  const row = page.getByRole("listitem", { name: "Battle FX+" });
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "移动到分类…" }).hover();
  await page.getByRole("menu", { name: "移动到分类…" }).getByRole("menuitem", { name: "场景" }).click();
  await expect(row).toHaveCount(0);
  await button(page, /^场景/).first().click();
  const panel = await filter(page);
  await checkbox(panel, "特效").check();
  await expect(row).toBeVisible();
  await button(panel, "为结果编辑标签").click();
  await expect(checkbox(page, "特效")).toBeChecked();
  await checkbox(page, "夏日").check();
  await button(page, "保存标签").click();
  await button(page, "编辑标签 Battle FX+").click();
  await expect(checkbox(page, "夏日")).toBeChecked();
  await page.keyboard.press("Escape");
  await noOverflow(page);
});

for (const theme of ["light", "dark"] as const) {
  test("组合筛选和标签管理的可访问性 · " + theme, async ({ page }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await detail(page, 900, 600);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.addScriptTag({ content: axe.source });
    const panel = await filter(page);
    await checkbox(panel, "夏日").check();
    await checkbox(panel, "常用").check();
    await audit(page, "多标签筛选");
    await button(panel, "管理标签").click();
    await audit(page, "管理标签");
    await button(page, "删除标签 夏日").click();
    await audit(page, "删除确认");
    await page.keyboard.press("Escape");
    await button(page, "完成").click();
    await button(page, "清空筛选").click();
    const cards = page.locator(".lm-choose");
    for (const row of await cards.all()) await row.click({ modifiers: ["Control"] });
    await button(page, "批量编辑标签").click();
    await audit(page, "批量标记");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "全局搜索" });
    await button(dialog, "Mod").click();
    const tags = await filter(dialog);
    await checkbox(tags, "特效").check();
    await noOverflow(page);
    await audit(page, "全局搜索标签");
  });
}

test("编辑后不再匹配时焦点返回筛选入口，长清单可滚动和收起", async ({ page }) => {
  await detail(page, 1100, 600);
  const panel = await filter(page);
  await checkbox(panel, "特效").check();
  await button(panel, "查看 1 项").click();
  const edit = button(page, "编辑标签");
  await edit.click();
  await checkbox(page, "特效").uncheck();
  await button(page, "保存标签").click();
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(button(page, /^标签筛选/)).toBeFocused();
  await button(page, "清除筛选").click();
  await expect(page.locator("[data-mod-id]:focus")).toHaveCount(1);
  await edit.click();
  const name = page.getByLabel("搜索或新建标签");
  for (let i = 1; i <= 12; i++) {
    await name.fill("摄影方案 " + i);
    await name.press("Enter");
  }
  const list = page.locator(".tag-dialog .tag-list");
  await expect(list).toBeVisible();
  expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  await button(page, "保存标签").click();
  await page.getByRole("separator", { name: /调节详情面板宽度/ }).press("End");
  await filter(page);
  for (let i = 1; i <= 6; i++) await checkbox(panel, "摄影方案 " + i).check();
  await button(panel, "查看 1 项").click();
  await noOverflow(page);
  const more = button(page, /查看全部筛选条件/);
  await expect(more).toBeVisible();
  await more.click();
  await expect(checkbox(panel, "摄影方案 6")).toBeChecked();
  await page.keyboard.press("Escape");
  await button(page, "清空筛选").click();
  await expect(button(page, "标签筛选")).toBeFocused();
});
