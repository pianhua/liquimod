import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name, exact: typeof name === "string" });

test.afterEach(async ({ page }) => expect(await page.pageErrors()).toEqual([]));

// 仅当前测试页注入 IPC。禁止使用用户仓库和外部目录做自动化回归。
function installTransport() {
  let sequence = 0;
  const callbacks = new Map<number, (m: unknown) => void>();
  const cancelled = new Set<string>();
  const requests: string[] = [];
  const file = (id: string, name: string) => ({
    id, name, bytes: 42958055, sha256: "ef".repeat(32),
    host: id.startsWith("app") ? "github.com" : "mods.example.org",
  });
  const resources = ["流萤 · 夏日外观", "黄泉 · 换色合集", "知更鸟 · 演出服", "镜流 · 霜华", "长名称测试".repeat(20)];
  Object.assign(window, {
    requests,
    __TAURI_INTERNALS__: {
      transformCallback(handler: (m: unknown) => void) { callbacks.set(++sequence, handler); return sequence; },
      unregisterCallback(id: number) { callbacks.delete(id); },
      async invoke(command: string, args: { id: string; address: string; path: string; progress: { id: number } }) {
        requests.push(command);
        switch (command) {
          case "check_app_update":
            return { current: "0.2.0-beta.1",
              latest: Reflect.get(window, "sameVersion") ? "0.2.0-beta.1" : "0.2.0-beta.2",
              include_preview: true, available: !Reflect.get(window, "sameVersion"),
              published: "2026-12-28", notes: "新增资源管理功能\n<<i>离线示例</i>>",
              files: [file("app1", "LiquiMod-Windows-x64.zip"), file("app2", "LiquiMod-Windows-x64-setup.exe")] };
          case "load_online_catalog":
            if (args.address.includes("wrong")) throw new Error("目录与当前游戏不匹配");
            return { title: "示例资源库", game: "hsr", host: "mods.example.org",
              items: resources.map((title, i) => ({
                title, author: i ? "飞鸟" : "星河", description: "仅用于本地验收，核对角色后再导入。", file: file("mod" + i, "Firefly-" + i + ".zip"),
              })) };
          case "cancel_online_download":
            cancelled.add(args.id);
            return;
          case "download_online_file": {
            const callback = callbacks.get(args.progress.id);
            callback?.({ index: 0, message: 20971520 });
            for (let i = 0; i < 20; ++i) {
              await new Promise((r) => setTimeout(r, 50));
              if (cancelled.delete(args.id)) throw "下载已取消";
            }
            callback?.({ index: 1, end: true });
            if (args.id === "mod2") throw "SHA-256 校验失败";
            return { path: "C:/QA/" + args.id + ".zip", cached: false };
          }
          case "verify_online_file": return "C:/QA/" + args.id + ".zip";
          case "list_import_destinations": return [];
          case "preview_install": return {
            name: args.path.split("/").at(-1)!, stamp: args.path, folder: false, warnings: [],
            candidates: [{ target: "Firefly", keyword: "Firefly", source: "name" }],
          };
          case "get_config": return { library_root: "C:/mock/Library", active_game: "hsr", theme: "auto" };
          case "get_game_status": return { running: false };
          case "list_mod_index": return [];
          default: return null;
        }
      },
    },
  });
}

async function openCatalog(page: Page) {
  await page.goto("/");
  await button(page, "导入 Mod").first().click();
  await page.getByRole("menuitem", { name: "在线资源" }).click({ timeout: 5000 });
  await expect(page.getByRole("heading", { name: "在线资源" })).toBeVisible();
  await page.evaluate(installTransport);
  const address = page.getByLabel("HTTPS 目录地址");
  await address.fill("https://mods.example.org/catalog.json");
  await address.press("Enter");
  await expect(button(page, "目录 5")).toBeVisible();
}

test("下载取消、失败重试与批量预览均不会直接安装", async ({ page }) => {
  await openCatalog(page);
  const search = page.getByLabel("搜索资源");
  await search.fill("星河 流萤");
  await expect(page.locator(".transfer")).toHaveCount(1);
  await search.clear();
  await button(page, /^下载 流萤/).click();
  await button(page, /^(?:下载|加入队列) 黄泉/).click();
  await button(page, /^取消下载 流萤/).click();
  await expect(button(page, /^重新下载 流萤/)).toBeVisible();
  await button(page, /^重新下载 流萤/).click();
  await button(page, /^(?:下载|加入队列) 知更鸟/).click();
  await button(page, /下载队列 3/).click();
  await expect(page.getByRole("alert")).toHaveText("SHA-256 校验失败", { timeout: 9000 });
  await expect(button(page, /^导入预览 知更鸟/)).toHaveCount(0);
  await button(page, "批量预览 2 项").click();
  const dialog = page.locator("dialog.import-review");
  await expect(dialog.locator(".entry")).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: "导入 2 项" })).toBeEnabled();
  const calls: string[] = await page.evaluate(() => Reflect.get(window, "requests"));
  expect(calls.filter((x) => x === "verify_online_file")).toHaveLength(2);
  expect(calls.filter((x) => x === "preview_install")).toHaveLength(2);
  expect(calls).not.toContain("install_mod");
});

test("退出资源面板后仍保留下载结果，单项复核后才打开导入", async ({ page }) => {
  await openCatalog(page);
  await button(page, /^下载 流萤/).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "仓库管理" })).toHaveCount(0);
  await button(page, "仓库管理").click();
  await button(page, "在线资源").click();
  await button(page, /^导入预览 流萤/).click();
  await expect(page.locator("dialog.import-review .entry")).toHaveCount(1);
  await expect(button(page, "确认导入")).toBeEnabled();
});

test("修改目录地址隐藏旧资源，读取失败仍可恢复原地址和搜索", async ({ page }) => {
  await openCatalog(page);
  const address = page.getByLabel("HTTPS 目录地址");
  const search = page.getByLabel("搜索资源");
  await expect(search).toBeFocused();
  await search.fill("星河");
  await address.fill("https://wrong.example.org/catalog.json");
  await expect(button(page, /^下载 流萤/)).toHaveCount(0);
  await address.press("Enter");
  await expect(page.getByRole("alert")).toContainText("与当前游戏不匹配");
  await button(page, "返回原目录").click();
  await expect(address).toHaveValue("https://mods.example.org/catalog.json");
  await expect(address).toBeFocused();
  await expect(search).toHaveValue("星河");
  await expect(page.locator(".transfer")).toHaveCount(1);
  await address.fill("https://example.org/changed.json");
  await address.press("Escape");
  await expect(button(page, /^下载 流萤/)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("键盘下载、取消、重试和校验后焦点始终留在当前操作", async ({ page }) => {
  await openCatalog(page);
  const download = button(page, /^下载 流萤/);
  await download.focus();
  await page.keyboard.press("Enter");
  await expect(button(page, /^取消下载 流萤/)).toBeFocused();
  await expect(page.getByLabel("HTTPS 目录地址")).toHaveJSProperty("readOnly", true);
  await page.keyboard.press("Enter");
  await expect(button(page, /^重新下载 流萤/)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, /^导入预览 流萤/)).toBeFocused();
  await expect(page.getByLabel("HTTPS 目录地址")).toHaveJSProperty("readOnly", false);
  await page.keyboard.press("Enter");
  await expect(page.locator("dialog.import-review .entry")).toHaveCount(1);
});

test("同版本号官方包标注手动重装风险，不自动下载", async ({ page }) => {
  await page.goto("/");
  await button(page, "设置").click();
  await page.getByRole("tab", { name: "关于" }).click();
  await page.evaluate(installTransport);
  await page.evaluate(() => Reflect.set(window, "sameVersion", true));
  await button(page, "检查更新").click();
  await expect(page.getByText("与官方最新版本号相同")).toBeVisible();
  await expect(page.getByText(/重新安装会替换本地构建/)).toBeVisible();
  const calls: string[] = await page.evaluate(() => Reflect.get(window, "requests"));
  expect(calls).not.toContain("download_online_file");
});

for (const theme of ["light", "dark"] as const) {
  test("在线目录长名称、栅格与无障碍 · " + theme, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await openCatalog(page);
    await page.addScriptTag({ content: axe.source });
    await button(page, /^文件信息 流萤/).click();
    const rects = await page.locator(".file-row .size").evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect().left));
    expect(rects).toHaveLength(5);
    expect(Math.max(...rects) - Math.min(...rects)).toBeLessThan(1);
    await audit(page, "在线目录");
    await button(page, /^下载 流萤/).click();
    await expect(button(page, /^导入预览 流萤/)).toBeVisible();
    await audit(page, "完成校验");
    expect(await page.locator(".mg-body, .transfer, .file-row, .mg-scroll").evaluateAll(
      (nodes) => nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).length,
    )).toBe(0);
  });

  test("软件更新需手动检查，说明仅显示纯文本 · " + theme, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 900, height: 600 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/");
    await button(page, "设置").click();
    await page.getByRole("tab", { name: "关于" }).click();
    await expect(button(page, "检查更新")).toBeVisible();
    await page.evaluate(installTransport);
    await page.addScriptTag({ content: axe.source });
    await expect(button(page, "下载 便携版")).toHaveCount(0);
    await button(page, "检查更新").click();
    await expect(page.getByText("可更新到 v0.2.0-beta.2")).toBeVisible();
    await button(page, "下载 便携版").click();
    await button(page, "安装说明").click();
    await page.getByText("更新内容", { exact: true }).click();
    await expect(page.getByRole("region", { name: "版本说明" })).toContainText("<i>离线示例</i>");
    await expect(page.locator("section.updates i")).toHaveCount(0);
    await audit(page, "手动更新");
    await button(page, "定位文件 便携版").click();
    const calls: string[] = await page.evaluate(() => Reflect.get(window, "requests"));
    expect(calls.filter((x) => /update|download|online/.test(x))).toEqual([
      "check_app_update", "download_online_file", "verify_online_file",
    ]);
  });
}
