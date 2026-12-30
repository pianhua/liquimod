import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
  await expect(page.locator(".lm-character").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-appearance", "glass");
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

test("最窄卡片能同时容纳双行武器名、警告图标与两位数计数", async ({ page }) => {
  const warning = page.locator(".lm-cardbody:has(.lm-warning)").first();
  const fits = await warning.evaluate((button) => {
    button.style.width = "144px";
    const label = button.querySelector<HTMLElement>(".lm-caption > b")!;
    const count = button.querySelector(".lm-count")!;
    count.replaceChildren(count.querySelector("svg")!, "12 / 35");
    return ["图莱杜拉的回忆", "未归属武器 / 通用"].every((text) => {
      label.textContent = text;
      return label.scrollHeight <= label.clientHeight + 1 && label.scrollWidth <= label.clientWidth + 1;
    });
  });
  expect(fits).toBe(true);
});

test("筛选底片反向切换从当前位置接续，文字和点击目标保持原位", async ({ page }) => {
  const result = await page.locator(".lm-elements").evaluate(async (group) => {
    const [all, first] = group.querySelectorAll("button");
    const bounds = (button: HTMLButtonElement) => {
      const { x, width } = button.getBoundingClientRect();
      const matrix = new DOMMatrixReadOnly(getComputedStyle(button, "::before").transform);
      return { center: x + width / 2 + matrix.e, width: width * matrix.a };
    };
    const move = async (button: HTMLButtonElement, time: number) => {
      button.click();
      await new Promise(requestAnimationFrame);
      const [motion] = button.getAnimations({ subtree: true })
        .filter((a) => (a.effect as KeyframeEffect).pseudoElement === "::before");
      motion.pause();
      motion.currentTime = time;
      return bounds(button);
    };

    const start = bounds(all);
    const end = bounds(first);
    const mid = await move(first, 55);
    const reversal = await move(all, 0);
    const hit = all.getBoundingClientRect();
    return { start, end, mid, reversal, hit: hit.x + hit.width / 2 };
  });
  expect(result.mid.center).toBeGreaterThan(result.start.center);
  expect(result.mid.center).toBeLessThan(result.end.center);
  expect(result.reversal.center).toBeCloseTo(result.mid.center, 1);
  expect(result.reversal.width).toBeCloseTo(result.mid.width, 1);
  expect(result.hit).toBe(result.start.center);
});

test("指针反光只跟随一个表面，滚动和系统动态偏好变更会清除", async ({ page }) => {
  const portraits = page.locator(".lm-portrait");
  const lit = page.locator('[style*="--lm-point"]');
  await portraits.first().hover({ position: { x: 52, y: 62 } });
  await expect(lit).toHaveCount(1);
  await expect(portraits.first()).toHaveCSS("--lm-point", "52px 62px");
  await portraits.nth(1).hover();
  await expect(lit).toHaveCount(1);
  await expect(portraits.first()).not.toHaveAttribute("style", /--lm-point/);
  await page.locator(".lm-library").evaluate((pane) => pane.scrollBy(0, 70));
  await expect(lit).toHaveCount(0);
  // 选择完全可见的第二行，避免浏览器为了悬停又把第一行滚回顶部。
  await portraits.nth(7).hover();
  await expect(lit).toHaveCount(1);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(lit).toHaveCount(0);
  await portraits.nth(8).hover();
  await page.getByRole("button", { name: "紧凑视图" }).press("Enter");
  await expect(page.locator(".lm-grid-compact")).toBeVisible();
  await expect(lit).toHaveCount(0);
  const layout = page.getByRole("group", { name: "图鉴布局" });
  expect(await layout.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.locator(".lm-cardbody").first().press("Enter");
  await expect(page.locator(".lm-detail .lm-avatar")).toHaveCSS("transform", "none");
});

test("进入详情时头像从原立绘出发，减少动态后立即落位", async ({ page }) => {
  const delta = await page.locator(".lm-cardbody").first().evaluate(async (button) => {
    if (!(button instanceof HTMLButtonElement)) throw new Error("卡片必须是可访问按钮");
    await button.querySelector("img")!.decode();
    const source = button.querySelector(".lm-portrait")!.getBoundingClientRect();
    button.click();
    await new Promise(requestAnimationFrame);
    const avatar = document.querySelector(".lm-detail .lm-avatar")!;
    const motion = avatar.getAnimations().find((a) => a.id === "lm-portrait")!;
    motion.pause();
    motion.currentTime = 0;
    const dest = avatar.getBoundingClientRect();
    return Math.max(Math.abs(source.x - dest.x), Math.abs(source.y - dest.y), Math.abs(source.width - dest.width));
  });
  expect(delta).toBeLessThan(.1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const avatar = page.locator(".lm-detail .lm-avatar");
  await expect(avatar).toHaveCSS("transform", "none");
  await expect(avatar).toHaveCSS("pointer-events", "none");
  await expect(page.getByRole("heading", { name: "黄泉" })).toBeVisible();
});

test("指针离开后反光原地渐隐，滚动或按键不会把它留在新内容上", async ({ page }) => {
  const portrait = page.locator(".lm-portrait").first();
  await portrait.hover({ position: { x: 84, y: 76 } });
  await expect(portrait).toHaveAttribute("data-lm-lit", "");
  const fade = await portrait.evaluate((node) => {
    const light = () => getComputedStyle(node, "::before");
    const motions = () => node.getAnimations({ subtree: true }).filter((a) =>
      (a.effect as KeyframeEffect).pseudoElement === "::before");
    motions().forEach((a) => a.finish());
    const start = light().translate;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    const exit = motions();
    for (const a of exit) {
      a.pause();
      a.currentTime = 90;
    }
    const mid = { opacity: Number(light().opacity), point: light().translate };
    exit.forEach((a) => a.finish());
    return { start, mid, end: light().opacity };
  });
  expect(fade.start).toBe("84px 76px");
  expect(fade.mid.point).toBe(fade.start);
  expect(fade.mid.opacity).toBeGreaterThan(0);
  expect(fade.mid.opacity).toBeLessThan(1);
  expect(fade.end).toBe("0");
  await expect(page.locator("[data-lm-lit]")).toHaveCount(0);
});

test("收藏仅在保存成功后反馈一次，悬停和轻弹不改变命中区", async ({ page }) => {
  const heart = page.getByRole("button", { name: "收藏赛芙", exact: true });
  const rect = await heart.boundingBox();
  await heart.hover();
  const size = await heart.evaluate(async (el) => {
    if (!(el instanceof HTMLButtonElement)) throw new Error("缺少收藏按钮");
    el.getAnimations({ subtree: true }).forEach((a) => a.finish());
    const hover = el.getBoundingClientRect().width;
    el.click();
    await new Promise(requestAnimationFrame);
    const motion = el.getAnimations({ subtree: true }).filter((a) => a.id.startsWith("lm-heart"));
    for (const a of motion) {
      a.pause();
      a.currentTime = 110;
    }
    return { hover, saved: el.getBoundingClientRect().width, ids: motion.map((a) => a.id).sort() };
  });
  expect(size.hover).toEqual(rect!.width);
  expect(size.saved).toEqual(rect!.width);
  expect(size.ids).toEqual(["lm-heart", "lm-heart-ring"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const effects = () => page.evaluate(() => document.getAnimations().filter((a) => a.id.startsWith("lm-heart")).length);
  await expect.poll(effects).toBe(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "我的收藏 1 位角色" }).click();
  await expect(page.getByRole("button", { name: "取消收藏赛芙" })).toBeVisible();
  expect(await effects()).toBe(0);
});

test("返回头像从标题落回滚动后的原位，期间点击命中真实卡片，滚动可中断", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const card = page.locator(".lm-cardbody").nth(10);
  await card.scrollIntoViewIfNeeded();
  await card.click();
  await page.locator(".lm-detail .lm-avatar img").evaluate((img) => (img as HTMLImageElement).decode());
  const errors = await page.getByRole("button", { name: "后退", exact: true }).evaluate(async (back) => {
    document.getAnimations().forEach((a) => a.finish());
    const start = document.querySelector(".lm-detail .lm-avatar")!.getBoundingClientRect();
    (back as HTMLButtonElement).click();
    await new Promise(requestAnimationFrame);
    const layer = document.querySelector<HTMLElement>(".lm-returning")!;
    const animation = layer.getAnimations().find((a) => a.id === "lm-portrait-return")!;
    const trigger = document.activeElement!;
    const dest = trigger.querySelector(".lm-portrait")!.getBoundingClientRect();
    animation.pause();
    const delta = (ms: number, expected: DOMRect) => {
      animation.currentTime = ms;
      const rect = layer.getBoundingClientRect();
      return Math.max(Math.abs(rect.x - expected.x), Math.abs(rect.y - expected.y), Math.abs(rect.width - expected.width));
    };
    const origin = delta(0, start);
    const end = delta(Number(animation.effect!.getTiming().duration) - .01, dest);
    const hit = document.elementFromPoint(dest.x + dest.width / 2, dest.y + dest.height / 2);
    const result = { origin, end, hit: trigger.contains(hit), inert: layer.inert };
    animation.currentTime = 70;
    trigger.closest(".lm-library")!.scrollTop = 0;
    return result;
  });
  expect(errors.origin).toBeLessThan(.1);
  expect(errors.end).toBeLessThan(.1);
  expect(errors.hit && errors.inert).toBe(true);
  await expect(page.locator(".lm-returning")).toHaveCount(0);
  await expect(card).toBeFocused();
  await expect(card.locator("img")).toHaveCSS("opacity", "1");
});

test("上下菜单从触发按钮一侧展开，面板边缘不漂移", async ({ page }) => {
  for (const selector of [".lm-sort", ".lm-caret", ".lm-preset-trigger"]) {
    const button = page.locator(selector).first();
    const result = await button.evaluate(async (btn) => {
      (btn as HTMLButtonElement).click();
      await new Promise(requestAnimationFrame);
      const menu = document.querySelector<HTMLElement>(".lm-popover")!;
      const anim = menu.getAnimations().find((a) => (a as CSSAnimation).animationName === "lm-glass-menu")!;
      anim.pause();
      anim.currentTime = 0;
      const first = menu.getBoundingClientRect();
      anim.finish();
      const final = menu.getBoundingClientRect();
      const anchor = btn.getBoundingClientRect();
      return {
        deltaX: final.left + parseFloat(getComputedStyle(menu).transformOrigin) - anchor.left - anchor.width / 2,
        deltaY: final.bottom <= anchor.top ? first.bottom - final.bottom : first.top - final.top,
      };
    });
    expect(Math.abs(result.deltaX), selector).toBeLessThan(.6);
    expect(Math.abs(result.deltaY), selector).toBeLessThan(.1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lm-popover")).toHaveCount(0);
  }
});

test("快速切换图鉴布局以最后一次点击为准，旧版 WebView 仍可用键盘切换", async ({ page }) => {
  const layout = page.getByRole("group", { name: "图鉴布局" });
  const cards = layout.getByRole("button", { name: "卡片视图" });
  const compact = layout.getByRole("button", { name: "紧凑视图" });
  await layout.evaluate(async (group) => {
    const [grid, list] = group.querySelectorAll("button");
    list.click();
    grid.click();
    await document.activeViewTransition?.finished;
  });
  await expect(cards).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".lm-grid-compact")).toHaveCount(0);
  await compact.click();
  await expect(page.locator(".lm-grid-compact")).toBeVisible();
  await page.evaluate(async () => {
    await document.activeViewTransition?.finished;
    Object.defineProperty(document, "startViewTransition", { value: undefined });
  });
  await cards.press("Enter");
  await expect(page.locator(".lm-grid-compact")).toHaveCount(0);
  await expect(cards).toBeFocused();
});

test("连续点击打断尚未就绪的过渡时，不会产生未处理的异常", async ({ page }) => {
  const errors = await page.getByRole("group", { name: "图鉴布局" }).evaluate(async (group) => {
    const button = group.querySelectorAll("button")[1];
    const rejected: string[] = [];
    window.addEventListener("unhandledrejection", (event) => rejected.push(String(event.reason)));
    button.click();
    button.click();
    await document.activeViewTransition!.finished;
    return rejected;
  });
  expect(errors).toEqual([]);
  await expect(page.locator(".lm-grid-compact")).toBeVisible();
});

test("按压反馈不会缩小按钮命中区或移动启动菜单的分界", async ({ page }) => {
  for (const selector of [".lm-actions .lm-primary", ".lm-start", ".lm-caret", ".lm-notice .lm-outline"]) {
    const button = page.locator(selector);
    const box = (await button.boundingBox())!;
    const x = box.x + box.width - 1;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      const hit = await button.evaluate((el, point) => {
        el.getAnimations({ subtree: true }).forEach((animation) => animation.finish());
        return document.elementFromPoint(point.x, point.y)?.closest("button") === el;
      }, { x, y });
      expect(hit, selector).toBe(true);
      expect(await button.boundingBox()).toEqual(box);
    } finally {
      await page.mouse.move(1, 1);
      await page.mouse.up();
    }
  }
});

test("减少透明度时导航与浮层使用实色，功能与焦点不变", async ({ page }) => {
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
  });
  const tools = page.locator(".lm-utilities");
  await expect(tools).toHaveCSS("backdrop-filter", "none");
  await expect(tools).toHaveCSS("background-color", /^rgb\(/);
  expect(await page.locator(".lm-app").evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("0");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("combobox", { name: "全局搜索" })).toBeFocused();
  const search = page.locator(".lm-cmdk");
  await expect(search).toHaveCSS("backdrop-filter", "none");
  await expect(search).toHaveCSS("background-color", /^rgb\(/);
  await page.keyboard.press("Escape");
  await expect(search).toBeHidden();
});
