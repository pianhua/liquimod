import { expect, test, type Locator } from "@playwright/test";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
  await expect(page.locator(".lm-character").first()).toBeVisible();
});

// 检查用户看到的边线，允许不同缩放比例下不足一个 CSS 像素的舍入差。
function aligned(a: number, b: number, description: string) {
  expect(Math.abs(a - b), description).toBeLessThanOrEqual(1);
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`无法测量 ${locator}`);
  return { ...box, right: box.x + box.width, centerY: box.y + box.height / 2 };
}

test("侧栏、页头和卡片的边线不受滚动条或视图切换影响", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const box = (selector: string) => bounds(page.locator(selector).first());
  for (const compact of [false, true]) {
    if (compact) {
      await page.getByRole("button", { name: "收起侧栏" }).click();
      await page.getByRole("button", { name: "紧凑视图" }).click();
    }
    const nav = await box(".lm-navscroll .lm-navitem");
    const foot = await box(".lm-navfoot .lm-navitem");
    const start = await box(".lm-pair");
    aligned(nav.x, foot.x, "分类与设置左边缘");
    aligned(nav.right, foot.right, "分类与设置右边缘");
    aligned(start.x, nav.x, "启动区左边缘");
    aligned(start.right, nav.right, "启动区右边缘");

    const grid = await box(".lm-grid");
    const filter = await box(".lm-filters");
    const search = await box(".lm-search");
    aligned(search.x, 1280 - search.right, "搜索框保持窗口居中");
    aligned(grid.x, (await box(".lm-heading h1")).x, "标题与首列");
    aligned(grid.right, (await box(".lm-heading .lm-primary")).right, "导入按钮与末列");
    aligned(grid.x, filter.x, "筛选栏左边缘");
    aligned(grid.right, filter.right, "筛选栏右边缘");
  }
});

test("标题栏在宽度切换点留出拖动空间，最小窗口默认分类完整可见", async ({ page }) => {
  for (const width of [900, 1060, 1061, 1120, 1121, 1199, 1200, 1400, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    const search = await bounds(page.locator(".lm-search"));
    const history = await bounds(page.locator(".lm-history"));
    const utilities = await bounds(page.locator(".lm-utilities"));
    aligned(search.x, width - search.right, "当前列表搜索框在窗口正中");
    aligned(search.centerY, history.centerY, "搜索与历史记录垂直居中");
    aligned(search.centerY, utilities.centerY, "搜索与工具区垂直居中");
    expect(search.x - history.right).toBeGreaterThanOrEqual(12);
    expect(utilities.x - search.right).toBeGreaterThanOrEqual(12);
  }
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.locator(".lm-navscroll .lm-navitem").last()).toBeInViewport({ ratio: 1 });
  const title = await bounds(page.locator(".lm-heading h1"));
  const notice = await bounds(page.locator(".lm-notices"));
  const grid = await bounds(page.locator(".lm-grid"));
  aligned(notice.x, grid.x, "配置提示与首列");
  aligned(notice.right, grid.right, "配置提示与末列");
  await page.getByRole("button", { name: /^黄泉 ·/ }).click();
  aligned(title.centerY, (await bounds(page.locator(".lm-heading h1"))).centerY, "进入详情时标题不跳动");
});

test("窗口按钮保留整高点击区，圆形反馈与工具栏居中对齐", async ({ page }) => {
  const bar = page.getByRole("banner");
  const names = ["最小化", "最大化", "关闭"];
  for (const [width, height, hitWidth, diameter] of [[1200, 800, 42, 32], [900, 600, 36, 28]]) {
    await page.setViewportSize({ width, height });
    const header = await bounds(bar);
    const tools = await bounds(bar.locator(".lm-utilities"));
    for (const name of names) {
      const button = bar.getByRole("button", { name, exact: true });
      const icon = button.locator("svg");
      const hit = await bounds(button);
      const face = await bounds(icon);
      expect(hit.width).toBe(hitWidth);
      expect(hit.height).toBe(header.height);
      aligned(face.centerY, tools.centerY, name + "与工具栏垂直居中");
      aligned(face.x + face.width / 2, hit.x + hit.width / 2, name + "水平居中");
      if (name === "关闭") aligned(hit.right, width, "关闭按钮可从最右侧点击");
      // 故意悬停在圆形之外，验证没有缩小点击范围。
      await button.hover({ position: { x: hit.width - 1, y: hit.height / 2 } });
      await expect(button).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(icon).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      expect([face.width, face.height]).toEqual([diameter, diameter]);
      await expect(icon).toHaveCSS("border-radius", "50%");
    }
    await page.mouse.move(0, 0);
    await bar.getByRole("button", { name: "切换明暗主题" }).focus();
    for (const name of names) {
      await page.keyboard.press("Tab");
      const button = bar.getByRole("button", { name, exact: true });
      await expect(button).toBeFocused();
      await expect(button.locator("svg")).toHaveCSS("outline-style", "solid");
    }
    await bar.getByRole("button", { name: "切换明暗主题" }).click();
  }
});

test("设置标题、状态、分组与高级选项在窄屏和宽屏共用边线", async ({ page }) => {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "游戏配置" }).click();
  const advanced = page.locator(".settings-advanced");
  await advanced.locator("summary").press("Enter");
  await expect(page.getByRole("slider", { name: "初始化延迟" })).toBeVisible();
  for (const width of [900, 1061, 1200, 1440, 1920]) {
    await page.setViewportSize({ width, height: 740 });
    const heading = await bounds(page.locator(".settings-page-head"));
    const main = await bounds(page.locator(".lm-main"));
    const left = await bounds(page.locator(".settings-nav-group > p").first());
    aligned(left.x - main.x, main.right - heading.right, "设置内容整体居中");
    for (const panel of await page.locator(".settings-hero, .settings-group, .settings-advanced").all()) {
      const box = await bounds(panel);
      aligned(heading.x, box.x, "设置面板左边缘");
      aligned(heading.right, box.right, "设置面板右边缘");
    }
    expect(await advanced.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
});

test("拉宽窗口时角色库不会丢列，卡片等宽且横纵间距一致", async ({ page }) => {
  let previous = 0;
  for (const width of [900, 1060, 1061, 1080, 1081, 1092, 1199, 1200, 1280, 1399, 1400, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    const cards = await page.locator(".lm-character").evaluateAll((nodes) =>
      nodes.map((node) => {
        const { left, right, top, bottom, width } = node.getBoundingClientRect();
        return { left, right, top, bottom, width };
      }));
    const first = cards[0];
    const row = cards.filter((card) => Math.abs(card.top - first.top) < 1);
    expect(row.length, `${width}px 的首行列数`).toBeGreaterThanOrEqual(previous);
    expect(row.length).toBeGreaterThanOrEqual(4);
    if (width === 1280) expect(row.length).toBe(6);
    const gap = cards[row.length].top - first.bottom;
    expect(gap).toBeGreaterThan(0);
    for (const [index, card] of row.entries()) {
      aligned(card.width, first.width, "同排卡片等宽");
      if (index) aligned(card.left - row[index - 1].right, gap, "行距与列距一致");
    }
    previous = row.length;
  }
});

for (const width of [900, 1200]) {
  test(`${width}px 下详情的标题、预览与操作区沿同一条线排列`, async ({ page }) => {
    await page.setViewportSize({ width, height: 600 });
    await page.getByRole("button", { name: /^黄泉 ·/ }).click();
    const inspector = page.locator(".lm-inspector");
    if (width === 900) {
      await page.locator(".lm-choose").first().click();
      await expect(inspector).toHaveClass(/lm-overlay/);
      await expect(inspector).toHaveCSS("animation-name", "none");
    }
    await expect(inspector).toBeVisible();
    const title = await bounds(inspector.getByRole("heading", { name: "Mod 详情" }));
    const art = await bounds(inspector.locator(".lm-art"));
    const name = await bounds(inspector.locator(".lm-modname"));
    const action = await bounds(inspector.locator("footer button").first());
    aligned(title.x, art.x, "详情标题与预览");
    aligned(art.x, name.x, "预览与名称左边缘");
    aligned(art.right, name.right, "预览与开关区右边缘");
    aligned(action.x, art.x, "底部操作与预览");
    const row = await bounds(page.locator(".lm-modrow").first());
    aligned(row.y, art.y, "首行与详情预览顶边");
  });
}

test("小窗设置开关与说明同排，诊断工具栏随正文在宽屏居中", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("tab", { name: "通用偏好" }).click();
  const toggle = page.getByRole("switch", { name: "多 Mod 风险提示" });
  const row = await bounds(page.locator(".lm-setting").filter({ has: toggle }));
  const control = await bounds(toggle);
  aligned(control.centerY, row.centerY, "风险提示开关垂直居中");
  aligned(control.right, row.right, "风险提示开关右对齐");

  await page.getByRole("button", { name: "诊断中心", exact: true }).click();
  await expect(page.locator(".diag-panel:visible")).toBeVisible();
  for (const width of [900, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    const panel = await bounds(page.locator(".diag-panel:visible"));
    const status = await bounds(page.locator(".diag-overview"));
    const refresh = await bounds(page.getByRole("button", { name: "重新检查", exact: true }));
    const main = await bounds(page.locator(".lm-main"));
    aligned(panel.x - main.x, main.right - panel.right, "诊断正文居中");
    aligned(panel.x, status.x, "概览和正文左边缘");
    aligned(panel.right, status.right, "概览和正文右边缘");
    aligned(panel.right, refresh.right, "重新检查按钮与正文");
  }
});
