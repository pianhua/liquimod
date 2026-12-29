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

test("仓库工具标题、搜索和分段筛选对齐，清空检索后焦点留在输入框", async ({ page }) => {
  const d = await manage(page, "按键管理");
  const search = d.getByRole("searchbox", { name: "检索按键" });
  const results = button(d, /^管理按键 /);
  await expect(results).toHaveCount(2);
  for (const [width, height] of [[900, 600], [1200, 800]]) {
    await page.setViewportSize({ width, height });
    await search.fill("找不到的按键");
    await expect(d.getByText("没有匹配的按键")).toBeInViewport({ ratio: 1 });
    const clear = button(d, "清空搜索");
    await expect(clear).toBeInViewport({ ratio: 1 });
    const center = (items: Element[]) => items.map((item) => {
      const rect = item.getBoundingClientRect();
      return rect.top + rect.height / 2;
    });
    const headings = await d.locator("nav h2, header h2").evaluateAll(center);
    const controls = await d.locator(".mg-toolbar input, .mg-toolbar .lm-segment, .mg-toolbar .lm-icon").evaluateAll(center);
    expect(headings).toHaveLength(2);
    expect(controls).toHaveLength(4);
    for (const line of [headings, controls]) expect(Math.max(...line) - Math.min(...line)).toBeLessThanOrEqual(1);
    await fit(page);
    await clear.click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(results).toHaveCount(2);
    const columns = await d.locator(".mg-scroll").evaluate((scroll) => {
      const left = (el: Element) => el.getBoundingClientRect().left;
      const headers = Array.from(scroll.querySelectorAll(".mg-head > span"), left);
      return [...scroll.querySelectorAll(".mg-row")].flatMap((row) => [
        [".key-mod .mg-cut", ".key-mod small"], [".mg-name:nth-child(2) strong", ".mg-name:nth-child(2) small"],
        [".caps kbd"], [":scope > span:nth-child(4)"],
      ].map((selectors, i) => Math.max(...selectors.map((selector) =>
        Math.abs(left(row.querySelector(selector)!) - headers[i])))));
    });
    expect(columns).toHaveLength(8);
    expect(Math.max(...columns)).toBeLessThanOrEqual(1);
    await fit(page);
  }
  await search.fill("Summer");
  await expect(results).toHaveCount(1);
  await search.press("Escape");
  await expect(search).toBeFocused();
  await expect(results).toHaveCount(2);
  await search.press("Escape");
  await expect(d).not.toBeVisible();
  await expect(button(page, "仓库管理")).toBeFocused();
});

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
  const owner = d.getByLabel("分区所属角色");
  await owner.click();
  await expect(owner).toHaveCSS("appearance", "base-select");
  await page.keyboard.press("Escape");
  await expect(owner).toBeFocused();
  await d.getByLabel("分区名称").fill("原装");
  await d.getByLabel("选择 Battle FX+").check();
  await button(d, "保存分区").click();
  await expect(d.getByText("已保存「原装」")).toBeVisible();
  await button(d, "关闭仓库管理").click();
  await button(page, /^黄泉 ·/).click();
  await button(page, "标签筛选").click();
  await page.getByLabel("Mod 合集筛选").selectOption({ label: "日常分享" });
  const outfit = page.getByLabel("外观分区筛选");
  const leftEdges = await page.locator(".filter-panel .source .lm-segment, .filter-panel select")
    .evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().left));
  expect(leftEdges).toHaveLength(3);
  expect(new Set(leftEdges).size).toBe(1);
  const panel = page.getByRole("dialog", { name: "组合筛选" });
  for (const height of [600, 680, 681, 741]) {
    await page.setViewportSize({ width: 900, height });
    await expect(panel.locator(".panel-foot")).toBeInViewport({ ratio: 1 });
    await expect.poll(() => panel.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    await expect(panel.locator(".options label").nth(1)).toBeInViewport({ ratio: 1 });
  }
  await page.setViewportSize({ width: 900, height: 600 });
  await outfit.click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(outfit).toBeFocused();
  await expect(outfit).toHaveValue("");
  await outfit.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(outfit.locator("selectedcontent")).toHaveText("原装");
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

test("组合筛选长名称收起时保留箭头，展开后显示全文，Esc 逐层返回", async ({ page }) => {
  const name = "长名称" + "SpringOutfit".repeat(3);
  const d = await manage(page);
  await button(d, "新建合集").click();
  await d.getByLabel("合集名称").fill(name);
  await d.getByLabel("选择 Summer Skin").check();
  await button(d, "保存合集").click();
  await expect(d.getByText("已保存「" + name + "」")).toBeVisible();
  await button(d, "关闭仓库管理").click();
  await button(page, /^黄泉 ·/).click();
  const trigger = button(page, /^标签筛选/);
  await trigger.click();
  const field = page.getByLabel("Mod 合集筛选");
  await field.selectOption({ label: name });
  const label = field.locator("selectedcontent");
  await expect(label).toHaveText(name);
  await expect(label).toHaveCSS("text-overflow", "ellipsis");
  expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const caret = field.locator("svg");
  await expect(caret).toBeInViewport({ ratio: 1 });
  const textRect = (await label.boundingBox())!;
  expect((await caret.boundingBox())!.x).toBeGreaterThan(textRect.x + textRect.width);
  await fit(page);
  await field.click();
  const row = field.locator("option:checked");
  await expect(row).toBeInViewport({ ratio: 1 });
  expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientHeight > 36)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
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
