import { expect, test, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

const button = (scope: Locator | Page, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

test("按键管理检索别名，保存后在详情页生效，Esc 分层返回", async ({ page }) => {
  await page.goto("/");
  await page.getByText("流萤", { exact: true }).first().click();
  await button(page, "按键管理").click();
  const dialog = page.getByRole("dialog", { name: "仓库管理" });
  const search = dialog.getByLabel("检索按键");
  await search.fill("流萤 shift");
  await button(dialog, "同键 1").click();
  const edit = button(dialog, "管理按键 Summer Skin KeySwapHead · Shift + ↑，回退 Shift + ↓");
  await edit.click();
  await expect(dialog.getByLabel("按键别名")).toBeFocused();
  await expect(dialog.getByText(/同键 Mod · Battle FX/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await edit.click();
  await dialog.getByLabel("按键别名").fill("更换发型");
  await button(dialog, "保存别名").click();
  await search.fill("更换发型");
  await expect(button(dialog, /^管理按键 /)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText("更换发型", { exact: true })).toBeVisible();
});

test("组合键跨 Mod 查看占用，返回恢复检索和焦点，可定位到仓库条目", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/");
  await button(page, "仓库管理").click();
  await button(page, "按键管理").click();
  const d = page.getByRole("dialog", { name: "仓库管理" });
  const search = d.getByRole("searchbox", { name: "检索按键" });
  const results = button(d, /^管理按键 /);
  await expect(results).toHaveCount(2);
  await search.fill("Summer Down+Shift");
  await expect(results).toHaveCount(1);
  const back = button(d, "查看回退键 Shift + ↓ 的占用 · Summer Skin");
  await back.press("Enter");
  await expect(button(d, "返回上次按键筛选")).toBeFocused();
  await expect(d.getByText("仓库内 2 个 Mod 使用此键")).toBeVisible();
  await expect(results).toHaveCount(2);
  await expect(search).toHaveValue("");
  await search.fill("Battle FX+");
  await expect(results).toHaveCount(1);
  await expect(button(d, "同键 1")).toBeVisible();
  await search.press("Escape");
  await expect(results).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(search).toHaveValue("Summer Down+Shift");
  await expect(back).toBeFocused();
  await expect(results).toHaveCount(1);
  await back.click();
  await button(d, "定位 Mod Battle FX+").click();
  await expect(d).not.toBeVisible();
  await expect(page.getByRole("listitem", { name: "Battle FX+" })).toBeVisible();
  await expect(page.getByRole("listitem", { name: "Summer Skin" })).toHaveCount(0);
});

test("从详情仅看当前 Mod，解除限定后可单独查看同时启用的同键项", async ({ page }) => {
  await page.goto("/");
  await button(page, "设置").click();
  await page.getByRole("tab", { name: "诊断与维护" }).click();
  await button(page, "初始化运行入口").click();
  await button(page, "确认关联").click();
  await expect(button(page, "重新关联入口")).toBeVisible();
  await button(page, "角色").click();
  await button(page, /^流萤/).first().click();
  const next = page.getByRole("region", { name: "Mod 列表" }).getByRole("switch", { name: "启用 Battle FX+" });
  await next.click();
  await expect(next).toBeChecked();
  await button(page, "按键管理").click();
  const d = page.getByRole("dialog", { name: "仓库管理" });
  const results = button(d, /^管理按键 /);
  await expect(results).toHaveCount(1);
  await expect(button(d, "全部 1")).toBeVisible();
  await expect(button(d, "同时启用 1")).toBeVisible();
  await button(d, "查看全部 Mod 的按键").click();
  await button(d, "同时启用 2").click();
  await expect(results).toHaveCount(2);
  await expect(d.getByText("同时启用", { exact: true })).toHaveCount(2);
  await button(d, "重新读取按键").click();
  await expect(results).toHaveCount(2);
  await expect(d.getByRole("button", { name: "同时启用 2" })).toHaveAttribute("aria-pressed", "true");
});

for (const theme of ["dark", "light"] as const) {
  test("最小置顶小窗筛选、键盘、风险提示与栅格 · " + theme, async ({ page }) => {
    await page.setViewportSize({ width: 328, height: 390 });
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
    await page.goto("/quick");
    const field = page.getByRole("searchbox");
    await expect(field).toBeFocused();
    await field.fill("流萤 夏日");
    await expect(page.getByRole("switch")).toHaveCount(1);
    await field.press("Escape");
    await expect(field).toHaveValue("");
    await field.press("ArrowDown");
    await expect(button(page, /预览 HD Textures 流萤/)).toHaveAttribute("aria-current", "true");
    await page.getByRole("switch", { name: "Battle FX+" }).click();
    await expect(page.getByText(/同角色已启用 2 个/)).toBeVisible();
    await expect(page.getByText(/F10/)).toHaveCount(0);
    await page.addScriptTag({ content: axe.source });
    await audit(page, "置顶小窗");
    const bounds = await page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return {
        bar: rect("input").left, row: rect(".pick strong").left, preview: rect(".thumb").left,
        info: rect(".info").top, last: rect(".items > div:last-of-type").bottom,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(bounds.bar).toBe(bounds.row);
    expect(bounds.row).toBe(bounds.preview);
    expect(bounds.last).toBeLessThanOrEqual(bounds.info);
    expect(bounds.overflow).toBe(0);
    await button(page, "已启用").click();
    await expect(page.getByRole("switch")).toHaveCount(2);
    await button(page, "收藏").click();
    await expect(page.getByRole("switch")).toHaveCount(0);
  });
  test("桌面选项与按键管理可访问性 · " + theme, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/");
    await page.addScriptTag({ content: axe.source });
    await button(page, "打开置顶小窗").waitFor();
    await button(page, "设置").click();
    await page.getByRole("tab", { name: "通用偏好" }).click();
    const tray = page.getByRole("switch", { name: /托盘/ });
    await expect(tray).not.toBeChecked();
    await tray.click();
    await expect(tray).toBeChecked();
    const shortcut = page.getByLabel("置顶小窗全局快捷键");
    await expect(shortcut).toHaveValue("");
    await shortcut.click();
    await expect(shortcut).toHaveCSS("appearance", "base-select");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(shortcut).toHaveValue("Ctrl+Alt+Q");
    await expect(shortcut.locator("selectedcontent")).toHaveText("Ctrl + Alt + Q");
    await audit(page, "桌面偏好");
    await button(page, "仓库管理").click();
    const d = page.getByRole("dialog", { name: "仓库管理" });
    await button(d, "按键管理").click();
    await button(d, /^管理按键 Summer Skin/).click();
    await audit(page, "按键别名");
  });
}
