import { expect, test, type Locator, type Page } from "@playwright/test";

// 使用生产前端内置的浏览器示例数据，禁止这组测试连到原生 IPC。
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
  await expect(page.locator(".lm-character").first()).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

async function center(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const rect = await locator.boundingBox();
  if (!rect) throw new Error("拖动目标不可见");
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.locator(
    "body, .lm-bar, .lm-main, .lm-heading, .lm-actions, .lm-elements, .lm-filters, .lm-scroll, .lm-info, .lm-batch",
  ).evaluateAll((nodes) => nodes
    .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
    .map((el) => el.className));
  expect(overflow).toEqual([]);
}

test("从全局搜索打开通用偏好，明暗选择能跟随或独立于系统主题", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "全局搜索" });
  await search.fill("快捷键");
  await page.getByRole("option", { name: /通用偏好/ }).click();
  const root = page.locator("html");
  const automatic = button(page, "跟随系统");
  await expect(automatic).toHaveAttribute("aria-pressed", "true");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await button(page, "暗色").click();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme-choice", "dark");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await automatic.click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByText("常用快捷键", { exact: true }).click();
  await expect(page.getByText("手动热重载", { exact: true })).toBeVisible();
  await expectNoOverflow(page);
});

test("最小窗口保持筛选和启动选项可用，折叠侧栏不影响设置导航", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, "切换明暗主题").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expectNoOverflow(page);
  await button(page, "仅看有 Mod").click();
  await expect(button(page, "仅看有 Mod")).toHaveAttribute("aria-pressed", "true");
  await button(page, "收起侧栏").click();
  await button(page, "启动选项").click();
  await expect(page.getByRole("menuitem", { name: "纯净启动" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(page, "启动选项")).toBeFocused();
  await button(page, "设置").click();
  await expect(page.locator(".lm-nav [aria-current=page]")).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "游戏配置" }).locator("span")).toBeVisible();
  await expectNoOverflow(page);
  await button(page, "诊断中心").click();
  await expect(page.locator(".lm-nav [aria-current=page]")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "诊断中心" })).toBeVisible();
  await expectNoOverflow(page);
});

test("筛选、搜索、切换布局和收藏使用同一组角色", async ({ page }) => {
  const cards = page.locator(".lm-character");
  const count = await cards.count();
  await button(page, "火").click();
  await button(page, "仅看有 Mod").click();
  await button(page, "紧凑视图").click();
  const firefly = button(page, /^流萤 · 2\/2 · 火/);
  await expect(firefly).toBeVisible();
  await expect(firefly).toHaveAccessibleDescription(/多个 Mod 可能互相影响/);
  await button(page, "收藏流萤").click();
  await expect(button(page, "取消收藏流萤")).toBeVisible();
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("searchbox")).toBeFocused();
  await page.getByRole("searchbox").fill("不存在的角色");
  await button(page, "清除筛选").click();
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(cards).toHaveCount(count);
  await button(page, "我的收藏 1 位角色").click();
  await expect(cards).toHaveCount(1);
  await expect(button(page, "紧凑视图")).toHaveAttribute("aria-pressed", "true");
  await button(page, "取消收藏流萤").click();
  await expect(page.getByRole("heading", { name: "还没有收藏" })).toBeVisible();
});

test("键盘收藏置顶后跟随原按钮，移除后落到相邻项或空状态", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, "收藏白露").press("Enter");
  const bailu = button(page, "取消收藏白露");
  await expect(bailu).toBeFocused();
  await expect(bailu).toBeInViewport();
  await button(page, "收藏流萤").press("Space");
  await expect(button(page, "取消收藏流萤")).toBeFocused();
  await button(page, "我的收藏 2 位角色").click();
  await bailu.press("Enter");
  const last = button(page, "取消收藏流萤");
  await expect(last).toBeFocused();
  await last.press("Enter");
  await expect(button(page, "浏览角色库")).toBeFocused();
});

test("滚动后进入详情再后退，恢复原位置及卡片焦点", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const library = page.locator(".lm-library");
  const last = page.locator(".lm-cardbody").last();
  await last.scrollIntoViewIfNeeded();
  const top = await library.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(0);
  await last.click();
  await expect(page.locator(".lm-detail")).toBeVisible();
  await expectNoOverflow(page);
  await button(page, "后退").click();
  await expect(last).toBeFocused();
  await expect.poll(() => library.evaluate((el) => el.scrollTop)).toBeCloseTo(top, 0);
});

test("预览对比整个仓库，Esc 逐层返回，只有点击应用才改变启用状态", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, /^黄泉 ·/).click();
  const list = page.getByRole("region", { name: "Mod 列表" });
  const current = list.getByRole("switch", { name: "启用 Summer Skin" });
  const next = list.getByRole("switch", { name: "启用 Battle FX+" });
  await expect(current).toBeChecked();
  await expect(next).not.toBeChecked();
  await button(page, "预设").click();
  const preview = button(page, "预览预设 截图模式");
  await preview.press("Enter");
  const dialog = page.getByRole("dialog", { name: "预览预设 截图模式" });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("listitem")).toHaveCount(3);
  await expect(dialog).toContainText("HD Textures");
  const before = await dialog.evaluate((el) => el.clientHeight);
  await button(page, "将停用 1").click();
  await expect(dialog.getByRole("listitem")).toHaveText(/将停用\s*Summer Skin\s*流萤/);
  expect(await dialog.evaluate((el) => el.clientHeight)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(preview).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "预设")).toBeFocused();
  await expect(current).toBeChecked();
  await expect(next).not.toBeChecked();

  await button(page, "预设").click();
  await button(page, "截图模式 应用预设").click();
  await expect(next).toBeChecked();
  await expect(current).not.toBeChecked();
  await button(page, "预设").click();
  await preview.click();
  await expect(dialog).toContainText("当前启用状态与预设一致");
  await expect(button(page, "保持启用 2")).toBeVisible();
  await button(page, "返回预设").click();
  await expect(preview).toBeFocused();
  await expectNoOverflow(page);
});

test("小窗口按预设名查找，方向键选择预览，返回后保留搜索词和覆盖提醒", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const trigger = button(page, "预设");
  await trigger.click();
  const draft = page.getByRole("textbox", { name: "预设名称" });
  for (const name of ["FX 01", "FX 02", "FX 03", "FX 04", "远景".repeat(30)]) {
    await draft.fill(name);
    await draft.press("Enter");
    await expect(button(page, `预览预设 ${name}`)).toBeEnabled();
  }
  await page.keyboard.press("Escape");
  await trigger.press("Enter");
  const search = page.getByRole("searchbox", { name: "按名称搜索预设" });
  await expect(search).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(search).toBeFocused();
  await search.fill("fx");
  await expect(button(page, /^预览预设 /)).toHaveCount(4);
  await search.press("ArrowDown");
  await expect(button(page, "预览预设 FX 01")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const preview = button(page, "预览预设 FX 02");
  await expect(preview).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "预览预设 FX 02" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toBeFocused();
  await expect(search).toHaveValue("fx");
  await draft.fill("截图模式");
  await expect(button(page, "覆盖")).toBeInViewport({ ratio: 1 });
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(draft).toHaveValue("截图模式");
  await expect(button(page, /^预览预设 /)).toHaveCount(7);
  await expect(page.locator(".lm-preset-pop")).toBeInViewport({ ratio: 1 });
  await search.press("Escape");
  await expect(trigger).toBeFocused();
});

test("预设浮层可点击，新建分类对话框归还焦点并显示通知", async ({ page }) => {
  await button(page, "预设").click();
  const field = page.locator(".lm-preset-input");
  await field.click();
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toBeHidden();
  await expect(button(page, "预设")).toBeFocused();

  const add = button(page, "新建分类");
  await add.click();
  const input = page.getByLabel("分类名称");
  await expect(input).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await add.click();
  await input.fill("界面测试");
  await input.press("Enter");
  await expect(page.locator(".lm-toast")).toContainText("已新建分类");
  await expect(add).toBeFocused();
});

test("拖动和键盘调整分栏，再拖动手柄完成排序", async ({ page }) => {
  await button(page, /^黄泉 ·/).click();
  const splitter = page.getByRole("separator", { name: "拖拽调节详情面板宽度" });
  const { x, y } = await center(splitter);
  const before = Number(await splitter.getAttribute("aria-valuenow"));
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 106, y, { steps: 6 });
  await page.mouse.up();
  await expect(splitter).toHaveAttribute("aria-valuenow", String(before + 106));
  await splitter.press("End");
  await expectNoOverflow(page);
  await splitter.press("Home");
  await expect(splitter).toHaveAttribute("aria-valuenow", "300");
  await expectNoOverflow(page);

  const rows = page.getByRole("listitem");
  const first = await rows.first().getAttribute("aria-label");
  const from = await center(button(page, "拖拽手柄").first());
  const to = await center(rows.last());
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, to.y + 18, { steps: 8 });
  await expect(page.locator("[data-drag-preview]")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("[data-drag-preview]")).toHaveCount(0);
  await expect(rows.last()).toHaveAttribute("aria-label", first!);
  await expect(page.locator(".lm-toast")).toContainText("已更新 Mod 自定义排序");
});

test("小窗网格抽屉的键盘焦点随打开和关闭移动", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, /^黄泉 ·/).click();
  await button(page, "卡片网格视图").click();
  const row = page.getByRole("listitem").first();
  await row.press("Enter");
  await expect(button(page, "关闭详情")).toBeFocused();
  await expectNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(row).toBeFocused();
});

test("切换到原神后能筛选武器并从搜索空态返回", async ({ page }) => {
  await button(page, "设置").click();
  await button(page, /^切换游戏，当前/).click();
  await page.getByRole("menuitemradio", { name: /原神/ }).click();
  await button(page, "切换游戏").click();
  await expect(button(page, "风之翼")).toBeVisible();
  await button(page, /^武器(?: \d+ 个 Mod)?$/).click();
  await button(page, "长柄武器").click();
  await expect(button(page, /^护摩之杖/)).toBeVisible();
  await button(page, "紧凑视图").click();
  await page.getByRole("searchbox").fill("不存在的武器");
  await button(page, "清除筛选").click();
  await expect(button(page, /^千夜浮梦/)).toBeVisible();
  await expectNoOverflow(page);
  await button(page, /^千夜浮梦/).click();
  const artwork = page.locator(".lm-weapon-detail .lm-heading .lm-avatar img");
  await expect(artwork).toHaveCSS("object-fit", "contain");
  await expect(artwork).toHaveCSS("transform", "none");
  expect(await artwork.evaluate((el) => parseFloat(getComputedStyle(el).paddingTop))).toBeGreaterThan(0);
  await expect(button(page, "配置目录")).toBeVisible();
  await expect(page.getByText("尚未配置 3Dmigoto Mods 目录")).toHaveCount(1);
});

test("最小窗口能使用所有设置分区和诊断页签", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, "设置").click();
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(7);
  for (const tab of await tabs.all()) {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expectNoOverflow(page);
  }
  await button(page, "诊断中心").click();
  for (const section of ["运行环境", "Mod 部署", "冲突检查"]) {
    await button(page, section).click();
    await expect(button(page, section)).toHaveAttribute("aria-pressed", "true");
    await expectNoOverflow(page);
  }
});

test("全局搜索支持鼠标与 Ctrl K，退出后保留当前页搜索", async ({ page }) => {
  await page.getByRole("searchbox").fill("流萤");
  await button(page, "全局搜索 Ctrl K").click();
  const input = page.getByRole("combobox", { name: "全局搜索" });
  await expect(input).toBeFocused();
  await input.fill("黄泉");
  await expect(page.getByRole("option", { name: /黄泉/ }).first()).toBeVisible();
  await input.press("Escape");
  await expect(button(page, "全局搜索 Ctrl K")).toBeFocused();
  await expect(page.getByRole("searchbox")).toHaveValue("流萤");
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await input.fill("黄泉");
  await input.press("Enter");
  await expect(page.getByRole("heading", { name: "黄泉" })).toBeVisible();
});

test("快速重开时上一次关闭事件不会打断新的全局搜索", async ({ page }) => {
  await button(page, "全局搜索 Ctrl K").click();
  const input = page.getByRole("combobox", { name: "全局搜索" });
  await expect(input).toBeFocused();
  await input.evaluate(async (field) => {
    const dialog = field.closest("dialog")!;
    const closed = new Promise<void>((resolve) => {
      dialog.addEventListener("close", () => resolve(), { once: true });
    });
    // 同一帧内等 Esc 更新对话框，再在浏览器派发原生 close 之前按 Ctrl+K。
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await Promise.resolve();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }));
    await closed;
  });
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(button(page, "全局搜索 Ctrl K")).toBeFocused();
});

test("从菜单打开搜索时收起旧菜单，方向键和 Esc 只影响当前搜索", async ({ page }) => {
  await page.locator(".lm-cardbody").first().click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Control+k");
  const overlay = page.getByRole("combobox", { name: "全局搜索" });
  await expect(overlay).toBeFocused();
  await expect(page.locator(".lm-context")).toHaveCount(0);
  await expect(overlay).toHaveAttribute("aria-activedescendant", "lm-cmdk-opt-0");
  await overlay.press("ArrowDown");
  await expect(overlay).toHaveAttribute("aria-activedescendant", "lm-cmdk-opt-1");
  await page.getByRole("option").nth(3).hover();
  await expect(overlay).toHaveAttribute("aria-activedescendant", "lm-cmdk-opt-3");
  await overlay.fill("流萤");
  await expect(overlay).toHaveAttribute("aria-activedescendant", "lm-cmdk-opt-0");
  await overlay.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, /^排序 ·/).click();
  await expect(page.getByRole("menu", { name: "排序" })).toBeVisible();
  await page.keyboard.press("Control+f");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("键盘导航按实时列数移动，末行和输入控件不越界", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const grid = page.locator(".lm-grid");
  const cards = page.locator(".lm-cardbody");
  for (const layout of ["卡片视图", "紧凑视图"]) {
    if (layout === "紧凑视图") await button(page, layout).click();
    // 视图过渡会在旧画面捕获后更新布局，按生效后的列数验证导航。
    await expect(button(page, layout)).toHaveAttribute("aria-pressed", "true");
    const columns = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    await cards.first().press("ArrowDown");
    await expect(cards.nth(columns)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(cards.nth(columns + 1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(cards.last()).toBeInViewport();
    await page.keyboard.press("ArrowDown");
    await expect(cards.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(cards.first()).toBeFocused();
    await expect(cards.first()).toBeInViewport();
  }
  const fav = button(page, "收藏流萤");
  await fav.press("ArrowUp");
  await expect(fav).toBeFocused();
  await button(page, /^黄泉 ·/).click();
  const rows = page.locator(".lm-listing .lm-modrow");
  await rows.first().press("ArrowDown");
  await expect(rows.last()).toBeFocused();
  await expect(rows.last()).toHaveClass(/lm-selected/);
  await page.keyboard.press("ArrowDown");
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toHaveClass(/lm-selected/);
});

test("启用项定位保留筛选和勾选，显式清除后从空结果返回同一 Mod", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await button(page, /^黄泉 ·/).click();
  const search = page.getByRole("searchbox");
  const target = page.getByRole("listitem", { name: "Summer Skin" });
  await page.getByRole("separator", { name: /调节详情面板宽度/ }).press("End");
  await search.fill("Summer");
  await button(page, "定位已启用 Mod").press("Enter");
  await expect(target).toBeFocused();
  await expect(search).toHaveValue("Summer");
  await expectNoOverflow(page);

  await target.locator(".lm-choose").click({ modifiers: ["Control"] });
  await search.fill("没有匹配项");
  const reveal = button(page, "筛选外 1 项已启用，清除筛选并定位");
  await expect(reveal).toBeInViewport({ ratio: 1 });
  await expectNoOverflow(page);
  await reveal.click();
  await expect(search).toHaveValue("");
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });

  await button(page, "卡片网格视图").click();
  await button(page, "定位已启用 Mod").click();
  await expect(target).toBeFocused();
  await expect(target.getByRole("switch")).toBeChecked();
  await expect(button(page, "关闭详情")).toBeHidden();
  await expect(page.getByRole("toolbar", { name: "批量操作栏" })).toContainText("已选中 1 项");
  await expectNoOverflow(page);
});

test("最小窗口连续多选不会打开抽屉，筛选后提示仍选中的隐藏项", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, /^黄泉 ·/).click();
  await button(page, "卡片网格视图").click();
  const grid = page.getByRole("region", { name: "Mod 卡片网格" });
  const cards = grid.locator(".lm-choose");
  await cards.first().click({ modifiers: ["Control"] });
  const bar = page.getByRole("toolbar", { name: "批量操作栏" });
  await expect(bar).toContainText("已选中 1 项");
  await expect(button(page, "关闭详情")).toBeHidden();
  await cards.last().click({ modifiers: ["Shift"] });
  await expect(grid.getByRole("button", { name: "选择此 Mod", pressed: true })).toHaveCount(2);
  await expect(bar).toContainText("已选中 2 项");
  await button(page, "已启用").click();
  await expect(cards).toHaveCount(1);
  await expect(bar).toContainText("含 1 项隐藏");
  await expectNoOverflow(page);
  await bar.getByRole("button", { name: "卸载" }).click();
  const dialog = page.getByRole("dialog", { name: "批量卸载 Mod" });
  await expect(dialog).toContainText("1 项不在当前筛选结果中");
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(bar).toContainText("已选中 2 项");
  // 先前勾选的第一项已被过滤，焦点回退到可见的卡片。
  await bar.getByRole("button", { name: /取消选择/ }).click();
  await expect(grid.getByRole("listitem")).toBeFocused();
  await page.keyboard.press("Control+a");
  await expect(bar).toContainText("已选中 1 项");
  await cards.first().click();
  await expect(button(page, "关闭详情")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await button(page, "全部").click();
  await expect(cards).toHaveCount(2);
});

test("最窄分栏仍可批量操作，菜单和确认弹窗逐层退出", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await button(page, /^黄泉 ·/).click();
  const list = page.getByRole("region", { name: "Mod 列表" });
  for (const row of await list.getByRole("listitem").all()) {
    await row.hover();
    await row.getByRole("button", { name: "选择此 Mod" }).click();
  }
  const bar = page.getByRole("toolbar", { name: "批量操作栏" });
  await expect(bar).toContainText("已选中 2 项");
  await page.getByRole("separator", { name: /调节详情面板宽度/ }).press("End");
  await expectNoOverflow(page);
  const listBounds = await list.boundingBox();
  const bounds = await bar.boundingBox();
  if (!bounds || !listBounds) throw new Error("多选时列表或工具栏消失");
  expect(bounds.x).toBeGreaterThanOrEqual(listBounds.x);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(listBounds.x + listBounds.width);
  expect(bounds.y).toBeGreaterThanOrEqual(listBounds.y + listBounds.height);
  for (const action of await bar.getByRole("button").all()) {
    await expect(action).toBeInViewport({ ratio: 1 });
  }
  const enable = bar.getByRole("button", { name: "启用", exact: true });
  await expect(enable).toBeDisabled();
  await expect(enable).toHaveAttribute("title", "请先配置 Mods 目录");
  const category = bar.getByRole("button", { name: "分类" });
  await category.click();
  const menu = page.getByRole("menu", { name: "批量移动到分类" });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(category).toBeFocused();
  const remove = bar.getByRole("button", { name: "卸载" });
  await remove.click();
  const confirm = page.getByRole("dialog", { name: "批量卸载 Mod" });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(confirm).toContainText("回收站");
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(remove).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByRole("listitem").last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(list.getByRole("listitem").first()).toBeFocused();
  await expect(page.locator(".lm-inspector")).toBeVisible();
});

test("详情底部分类菜单向上展开，Esc 只关菜单并归还焦点", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  await button(page, /^黄泉 ·/).click();
  const anchor = page.locator(".lm-inspector").getByRole("button", { name: /^移到分类/ });
  await anchor.click();
  const menu = page.getByRole("menu", { name: "移到分类" });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole("menuitemradio", { checked: true })).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitemradio").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(anchor).toBeFocused();
  await expect(page.locator(".lm-inspector")).toBeVisible();
});

test("右键子菜单在窗口内展开，方向键和 Esc 逐级返回", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await button(page, /^黄泉 ·/).click();
  const row = page.getByRole("listitem").first();
  await row.click({ button: "right" });
  const move = page.getByRole("menuitem", { name: "移动到分类…" });
  await move.hover();
  const submenu = page.getByRole("menu", { name: "移动到分类…" });
  await expect(submenu).toBeInViewport({ ratio: 1 });
  await submenu.getByRole("menuitem").first().hover();
  await page.keyboard.press("Escape");
  await expect(submenu).toBeHidden();
  await expect(move).toBeFocused();
  await move.press("ArrowRight");
  await expect(submenu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(submenu.getByRole("menuitem").last()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(move).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(row).toBeVisible();
});

test("长名称与行工具互不遮挡，重命名时方向键留在输入框", async ({ page }) => {
  await button(page, /^黄泉 ·/).click();
  const rows = page.getByRole("listitem");
  const row = rows.filter({ hasText: "Summer Skin" });
  await row.hover();
  await row.getByRole("button", { name: /重命名/ }).click();
  const input = page.getByRole("textbox", { name: "新名字 Summer Skin" });
  await input.press("ArrowUp");
  await expect(input).toBeFocused();
  const name = "特别时装" + "_ABCDEFGHIJKLMNOPQRSTUVWXYZ_001".repeat(3);
  await input.fill(name);
  await input.press("Enter");
  const renamed = page.getByRole("listitem", { name });
  await renamed.click();
  await expect(page.locator(".lm-modname")).toContainText(name);
  const split = page.getByRole("separator", { name: /调节详情面板宽度/ });
  for (const key of ["End", "Home"]) {
    await split.press(key);
    await renamed.hover();
    const title = await renamed.locator(".lm-rowtext > div").boundingBox();
    const tools = await renamed.locator(".lm-rowactions").boundingBox();
    expect(title && tools && (title.x + title.width <= tools.x || title.y + title.height <= tools.y)).toBe(true);
    await expectNoOverflow(page);
  }
});

test("高分辨率和临界宽度保留工具，减少动态效果时无过渡", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1060, 1061, 1440, 1920]) {
    await page.setViewportSize({ width, height: 768 });
    await expectNoOverflow(page);
    await expect(button(page, "紧凑视图")).toBeInViewport();
    await expect(button(page, "全局搜索 Ctrl K")).toBeInViewport();
  }
  const card = page.locator(".lm-character").first();
  await card.hover();
  expect(await card.evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
  expect(await card.evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  expect(await card.locator("img").evaluate((el) => getComputedStyle(el).scale)).toBe("none");
});

test("设为封面和恢复默认后不跳图，通知不遮挡缩略图且可以继续键盘翻页", async ({ page }) => {
  await button(page, /^黄泉 ·/).click();
  await button(page, "预览 battle_01.png").click();
  const viewer = page.getByRole("dialog", { name: "图片预览" });
  const selected = viewer.getByRole("button", { name: "battle_01.png" });
  const strip = viewer.getByRole("group", { name: "图片列表" });
  await expect(viewer).toContainText("2 / 4");
  await viewer.getByRole("button", { name: "设为封面" }).click();
  await expect(viewer).toContainText("1 / 4");
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  const toast = page.locator(".lm-toast", { hasText: /设为 Mod 封面/ });
  await expect(toast).toBeVisible();
  await expect(page.locator(".lm-toast-stack:popover-open")).toHaveCount(1);
  expect(await toast.evaluate((node) => node.getBoundingClientRect().bottom))
    .toBeLessThan(await strip.evaluate((node) => node.getBoundingClientRect().top));
  await viewer.getByRole("button", { name: "恢复默认" }).click();
  await expect(viewer).toContainText("2 / 4");
  await expect(selected).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("button", { name: "closeup.jpg" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});

test("图片预览支持缩放、翻页、取消拖动，关闭后还原焦点", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 650 });
  await button(page, /^黄泉 ·/).click();
  const preview = button(page, "预览 preview.png");
  await preview.click();
  const viewer = page.getByRole("dialog", { name: "图片预览" });
  const ratio = button(page, "重置缩放");
  await expect(button(page, "关闭图片预览")).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: "全局搜索" })).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toContainText("battle_01.png");
  const stage = viewer.locator(".stage");
  const image = stage.locator("img");
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  await stage.hover();
  await page.mouse.wheel(0, -120);
  await expect(ratio).toContainText("115%");
  await page.keyboard.press("0");
  await stage.dblclick();
  await expect(ratio).toContainText("200%");
  const { x, y } = await center(stage);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 4 });
  await expect(image).toHaveAttribute("style", /translate3d\(60px, 40px/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(image).toHaveAttribute("style", /translate3d\(0px, 0px/);
  await expect(viewer).toBeVisible();
  for (let i = 0; i < 13; i++) await page.keyboard.press("=");
  await expect(ratio).toContainText("500%");
  await expect(button(page, "放大")).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expect(ratio).toContainText("100%");
  await expect(viewer.getByRole("button", { name: "closeup.jpg" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(preview).toBeFocused();
  await expect(page.locator(".lm-inspector")).toBeVisible();
});
