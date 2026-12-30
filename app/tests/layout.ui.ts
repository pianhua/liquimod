import { expect, test, type Locator } from "@playwright/test";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test.beforeEach(async ({ page }, { project }) => {
  await page.goto("/");
  expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
  await expect(page.locator("html")).toHaveAttribute("data-appearance", project.name);
  await expect(page.locator(".lm-character").first()).toBeVisible();
});

// 检查用户看到的边线，允许不同缩放比例下不足一个 CSS 像素的舍入差。
function aligned(a: number, b: number, description: string) {
  expect(Math.abs(a - b), description).toBeLessThanOrEqual(1);
}

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`无法测量 ${locator}`);
  return { ...box, right: box.x + box.width, centerX: box.x + box.width / 2, centerY: box.y + box.height / 2 };
}

async function checkCorner(container: Locator, icon: Locator, name: string) {
  const frame = await bounds(container);
  const face = await bounds(icon);
  aligned(face.width, face.height, name + "的按钮宽高");
  await expect(icon).toHaveCSS("border-radius", "50%");
  aligned(frame.right - face.centerX, face.centerY - frame.y, name + "的上、右边距");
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

test("标题栏与导入区分隔线共用一列，进入详情后导入按钮仍靠齐右边线", async ({ page }, { project }) => {
  const windowLine = page.getByRole("banner").locator(".lm-vline");
  const actions = page.locator(".lm-actions");
  const actionLine = actions.locator(".lm-vline");
  const importButton = actions.getByRole("button", { name: "导入 Mod" });
  const sizes = [
    [900, 600], [900, 800], [1023, 800], [1024, 800], [1060, 740], [1061, 741], [1080, 800], [1081, 800],
    [1200, 800], [1200, 700], [1399, 800], [1400, 800], [1440, 700],
  ];
  const gridEdges = new Map<number, number>();
  for (const detail of [false, true]) {
    if (detail) await page.getByRole("button", { name: /^黄泉 ·/ }).click();
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      const context = `${detail ? "角色详情" : "角色库"} ${width} × ${height}`;
      if (!detail) gridEdges.set(width, (await bounds(page.locator(".lm-grid"))).right);
      aligned((await bounds(importButton)).right, gridEdges.get(width)!, context + " 导入与末列");
      await expect(actions.locator(".lm-preset-trigger span")).toBeVisible();
      await expect(actions.locator(".lm-sort span")).toBeVisible();
      await expect(actionLine).toBeVisible();
      const upper = await bounds(windowLine);
      const lower = await bounds(actionLine);
      expect(lower.centerX, context + " 分隔线横坐标").toBe(upper.centerX);
      expect([lower.width, lower.height]).toEqual([upper.width, upper.height]);
      if (project.name === "glass") {
        const utilities = await bounds(page.locator(".lm-utilities"));
        const tools = await bounds(actions.locator(".lm-collection-tools"));
        aligned(utilities.x, tools.x, context + " 两排工具组左边缘");
        aligned(utilities.right, tools.right, context + " 两排工具组右边缘");
      }
    }
  }
});

test("最小窗口下详情操作保留完整排序名称，键盘顺序与视觉顺序一致", async ({ page }, { project }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.getByRole("button", { name: /^黄泉 ·/ }).click();
  const actions = page.locator(".lm-actions");
  const more = actions.getByRole("button", { name: "更多操作" });
  const preset = actions.getByRole("button", { name: "预设" });
  const sort = actions.getByRole("button", { name: /^排序/ });
  const add = actions.getByRole("button", { name: "导入 Mod" });
  await more.press("Enter");
  await expect(page.getByRole("menu", { name: "更多操作" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  for (const button of [preset, sort, add]) {
    await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
  }
  await sort.click();
  await page.getByRole("menuitemradio", { name: "启用状态置顶" }).click();
  await expect(sort.getByText("启用状态置顶")).toBeVisible();
  if (project.name === "glass") {
    aligned((await bounds(page.locator(".lm-utilities"))).x,
      (await bounds(actions.locator(".lm-collection-tools"))).x, "最长排序与标题栏工具组对齐");
  }
  const buttons = await Promise.all([more, preset, sort, add].map(bounds));
  for (let i = 1; i < buttons.length; i++) expect(buttons[i].x).toBeGreaterThan(buttons[i - 1].right);
  await add.click();
  await expect(page.getByRole("menu", { name: "导入 Mod" })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
});

test("紧凑武器详情在最长排序下完整显示类型、星级和数量，工具栏保持原高", async ({ page }) => {
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  await button("设置").click();
  await button(/^切换游戏，当前/).click();
  await page.getByRole("menuitemradio", { name: /原神/ }).click();
  await button("切换游戏").click();
  await button(/^武器(?: \d+ 个 Mod)?$/).click();
  await button(/^护摩之杖/).click();
  const heading = page.locator(".lm-heading");
  await expect(heading.getByText("长柄武器 · 5★")).toBeVisible();
  await button(/^排序 ·/).click();
  await page.getByRole("menuitemradio", { name: "启用状态置顶" }).click();
  for (const [width, height] of [[900, 600], [900, 800], [944, 740], [945, 741], [1081, 800]]) {
    await page.setViewportSize({ width, height });
    const labels = heading.locator("h1, .lm-meta > span, .lm-sort span");
    await expect(labels).toHaveCount(4);
    expect(await labels.evaluateAll((nodes) => nodes
      .filter((n) => !n.clientWidth || n.scrollWidth > n.clientWidth)
      .map((n) => n.textContent)), `武器信息 ${width} × ${height}`).toEqual([]);
    expect((await bounds(heading)).height).toBe(height <= 740 ? 72 : 88);
    const topLine = await bounds(page.getByRole("banner").locator(".lm-vline"));
    expect((await bounds(heading.locator(".lm-vline"))).centerX).toBe(topLine.centerX);
  }
});

test("标题区的菜单从同一下沿展开，不遮挡名称和数量", async ({ page }) => {
  const heading = page.locator(".lm-heading");
  const actions = heading.locator(".lm-actions");
  for (const [width, height] of [[900, 600], [1200, 800]]) {
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: /^黄泉 ·/ }).click();
    const row = await bounds(heading);
    for (const [name, panel] of [
      ["更多操作", page.getByRole("menu", { name: "更多操作" })],
      ["预设", page.locator(".lm-preset-pop")],
      [/^排序 ·/, page.getByRole("menu", { name: "排序" })],
      ["导入 Mod", page.getByRole("menu", { name: "导入 Mod" })],
    ] as const) {
      const trigger = actions.getByRole("button", { name });
      await trigger.click();
      await expect(panel).toBeInViewport({ ratio: 1 });
      aligned((await bounds(panel)).y, row.y + row.height, `${name} 面板上沿`);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    await heading.getByRole("button", { name: "返回" }).click();
  }
});

test("窗口按钮等距排列，关闭图标对准右上角平分线且点击区延伸到边缘", async ({ page }) => {
  const bar = page.getByRole("banner");
  const names = ["最小化", "最大化", "关闭"];
  // 宽度控制按钮间距，高度控制顶栏密度，两者可独立切换。
  for (const [width, height] of [[1200, 800], [900, 600], [900, 800], [1061, 740]]) {
    await page.setViewportSize({ width, height });
    const hitWidth = width <= 1060 ? 36 : 42;
    const diameter = width <= 1060 ? 28 : 32;
    const header = await bounds(bar);
    const tools = await bounds(bar.locator(".lm-utilities"));
    await checkCorner(bar, bar.locator(".lm-exit svg"), "主窗口");
    const toggle = await bounds(bar.locator(".lm-brand .lm-icon"));
    aligned(toggle.centerY, tools.centerY, "侧栏开关与工具栏");
    aligned(toggle.centerX, (await bounds(page.getByRole("button", { name: "新建分类" }))).centerX, "侧栏开关与新建分类");
    aligned(toggle.centerX, (await bounds(page.locator(".lm-favorites-link small"))).centerX, "侧栏开关与收藏数");
    expect(tools.x - (await bounds(bar.locator(".lm-search"))).right).toBeGreaterThanOrEqual(12);
    const centers = [];
    for (const name of names) {
      const button = bar.getByRole("button", { name, exact: true });
      const icon = button.locator("svg");
      const hit = await bounds(button);
      const face = await bounds(icon);
      if (name === "关闭") {
        expect(hit.width).toBeGreaterThanOrEqual(hitWidth);
        aligned(hit.right, width, "关闭按钮可从最右侧点击");
      } else {
        expect(hit.width).toBe(hitWidth);
      }
      expect(hit.height).toBe(header.height);
      aligned(face.centerY, tools.centerY, name + "与工具栏垂直居中");
      aligned(face.centerX, hit.x + hitWidth / 2, name + "在基础点击区内水平居中");
      centers.push(face.centerX);
      // 故意悬停在圆形之外，验证没有缩小点击范围。
      await button.hover({ position: { x: hit.width - 1, y: hit.height / 2 } });
      await expect(button).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(icon).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      expect([face.width, face.height]).toEqual([diameter, diameter]);
      await expect(icon).toHaveCSS("border-radius", "50%");
    }
    aligned(centers[1] - centers[0], centers[2] - centers[1], "三个窗口按钮等距");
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

test("游戏运行时搜索框仍居中，热重载工具组和搜索框之间可拖动", async ({ page }) => {
  // 只在浏览器内模拟运行状态，渲染真实标题栏，不触发任何原生命令。
  await page.addInitScript(() => {
    let id = 0;
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++id,
        async invoke(cmd: string) {
          if (cmd === "get_game_status") return { running: true };
          if (cmd === "get_config") return { active_game: "hsr", theme: "auto", favorite_characters: [] };
          if (cmd === "plugin:window|is_maximized") return false;
          if (cmd === "plugin:event|listen") return ++id;
          return [];
        },
      },
    });
  });
  await page.reload();
  await expect(page.getByRole("button", { name: "手动热重载 F10" })).toBeVisible();
  for (const width of [900, 980, 981, 1060, 1061, 1120, 1121, 1199, 1200, 1279, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator(".lm-search-all span")).toBeVisible();
    const search = await bounds(page.locator(".lm-search"));
    const tools = await bounds(page.locator(".lm-utilities"));
    aligned(search.centerX, width / 2, "当前列表搜索框在窗口正中");
    expect(tools.x - search.right, width + "px 下的拖动空间").toBeGreaterThanOrEqual(12);
  }
  expect(await page.pageErrors()).toEqual([]);
});

test("搜索框清空按钮及常用弹窗的关闭按钮保持等边留白", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const checkDialog = async (name: string) => {
    const close = dialog.getByRole("button", { name: /^关闭/ }).first();
    await expect(close).toBeVisible();
    for (const [width, height] of [[1200, 800], [900, 600]]) {
      await page.setViewportSize({ width, height });
      await checkCorner(dialog, close, name);
    }
    await close.click();
    await expect(dialog).toBeHidden();
  };
  const field = page.locator(".lm-search");
  await field.getByRole("searchbox").fill("流萤");
  await checkCorner(field, button("清空搜索"), "标题栏搜索");
  await button("清空搜索").click();
  await expect(field.getByRole("searchbox")).toBeFocused();
  await button("新建分类").click();
  await checkDialog("分类");
  await button("仓库管理").click();
  await checkDialog("仓库管理");
  await button("预设").click();
  await button("预览预设 截图模式").click();
  await checkDialog("预设预览");
});

test("图片预览、标签编辑和角色分配的关闭按钮不随说明文字偏移", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const checkAndDismiss = async (name: string) => {
    await expect(dialog).toBeVisible();
    await checkCorner(dialog, dialog.getByRole("button", { name: /^关闭/ }), name);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  };
  await page.getByRole("button", { name: /^黄泉 ·/ }).click();
  await page.getByRole("button", { name: "预览 preview.png" }).click();
  await checkAndDismiss("图片预览");
  await page.getByRole("button", { name: "编辑标签", exact: true }).click();
  await checkAndDismiss("标签编辑");
  await page.getByRole("button", { name: "卡片网格视图" }).click();
  await page.getByRole("listitem").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: /重新分配角色/ }).click();
  await checkAndDismiss("重新分配角色");
});

test("置顶小窗的关闭按钮与窗口上沿、右沿等距", async ({ page }) => {
  await page.goto("/quick");
  const close = page.getByRole("button", { name: "关闭小窗" });
  await expect(close).toBeVisible();
  for (const [width, height] of [[328, 390], [398, 564]]) {
    await page.setViewportSize({ width, height });
    await checkCorner(page.getByRole("main"), close, "置顶小窗");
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
    await checkCorner(inspector, inspector.getByRole("button", { name: "关闭详情" }), "详情面板");
    const tags = inspector.locator(".mod-tags");
    aligned((await bounds(tags.getByRole("button"))).right, art.right, "标签操作与预览右边缘");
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
