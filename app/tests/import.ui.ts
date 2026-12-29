import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { audit } from "./audit";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
});

// 先启动无 IPC 的浏览器示例。仅在当前标签页模拟原生选择器和分析结果，不访问本地文件。
async function mockSources(page: Page, count: number) {
  await page.goto("/");
  await expect(page.locator(".lm-character").first()).toBeVisible();
  expect(await page.evaluate(() => "__TAURI_INTERNALS__" in window)).toBe(false);
  await page.evaluate((total) => {
    const names = ["Summer.zip", "Unknown", "Collection.7z", "Holiday.rar", "Locked.zip", "Broken.zip"];
    const installed: string[] = [];
    Object.assign(window, {
      installed,
      __TAURI_INTERNALS__: {
        async invoke(cmd: string, args: { path: string; password?: string; character?: string }) {
          switch (cmd) {
            case "plugin:dialog|open":
              return Reflect.get(window, "nextSources") ??
                Array.from({ length: total }, (_, i) => "C:/QA/" + (names[i] ?? "Very_Long_Name_".repeat(7) + i + ".zip"));
            case "connect_external_mod":
              Reflect.set(window, "connected", [args.path, args.character]);
              return { status: "installed", character: args.character, mod_id: 1, warnings: [] };
            case "list_import_destinations": return [["Firefly", "Holiday"]];
            case "preview_install": {
              const file = args.path.split("/").at(-1)!;
              if (file === "Broken.zip") throw new Error("压缩包损坏");
              if (file === "Locked.zip" && args.password !== "test") return null;
              const matches = file === "Unknown" ? [] : file === "Collection.7z" ? ["Acheron", "Firefly"] : ["Firefly"];
              return {
                name: file.replace(/\.\w+$/, ""), stamp: file, folder: file === "Unknown", warnings: [],
                candidates: matches.map((target) => ({ target, keyword: target, source: "ini" })),
              };
            }
            case "install_mod":
              installed.push(args.path + "/" + args.character);
              return { status: "installed", character: args.character, mod_id: installed.length, warnings: [] };
            case "get_config": return { library_root: "C:/mock/Library", active_game: "hsr", theme: "auto" };
            case "get_game_status": return { running: false };
            case "get_characters":
            case "list_categories": return [];
            default: return null;
          }
        },
      },
    });
  }, count);
  await page.getByRole("button", { name: "导入 Mod", exact: true }).first().click();
}

async function openFiles(page: Page, count: number) {
  await mockSources(page, count);
  await page.getByRole("menuitem", { name: "导入压缩包" }).click();
  const dialog = page.locator("dialog.import-review");
  await expect(dialog.locator(".entry")).toHaveCount(count);
  await expect(dialog.getByText("等待分析")).toHaveCount(0);
  return dialog;
}

test("连接外部目录的归属下拉框在小窗口内滚动，选中不提前提交", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await mockSources(page, 0);
  await page.evaluate(() => Reflect.set(window, "nextSources", "C:/QA/External"));
  await page.getByRole("menuitem", { name: "连接外部目录" }).click();
  const dialog = page.getByRole("dialog", { name: "连接外部目录" });
  const field = dialog.getByLabel("归属角色、武器或分类");
  await expect(field).toBeFocused();
  await expect(field.locator("selectedcontent")).toHaveText(/\S/);
  await expect(field.locator("option:checked")).toHaveCount(1);
  await field.press("Enter");
  await expect(field).toHaveCSS("appearance", "base-select");
  await page.keyboard.press("End");
  await expect(field.locator("option").last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(field.locator("option").first()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("Firefly");
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => Reflect.get(window, "connected"))).toBeUndefined();
  await dialog.getByRole("button", { name: "连接", exact: true }).click();
  expect(await page.evaluate(() => Reflect.get(window, "connected"))).toEqual(["C:/QA/External", "Firefly"]);
});

test("导入复选框支持键盘、部分选中和系统高对比度", async ({ page }) => {
  const dialog = await openFiles(page, 6);
  const all = dialog.getByRole("checkbox", { name: "全选当前列表" });
  const first = dialog.locator(".entry").first().getByRole("checkbox");
  await expect(all).toBeChecked();
  await first.press("Space");
  await expect(first).not.toBeChecked();
  await expect(all).toBeChecked({ indeterminate: true });
  await expect(all).toHaveCSS("appearance", "none");
  await page.emulateMedia({ forcedColors: "active" });
  await expect(all).toHaveCSS("appearance", "auto");
  await expect(all).toBeChecked({ indeterminate: true });
  await all.press("Space");
  await expect(first).toBeChecked();
  await expect(all).toBeChecked();
  await expect(all).toBeFocused();
});

for (const [width, height, colorScheme] of [[900, 600, "light"], [1440, 900, "dark"]] as const) {
  test("导入清单滚动、列对齐与键盘目标选择 · " + colorScheme, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme });
    const dialog = await openFiles(page, 30);
    await page.addScriptTag({ content: axe.source });
    await expect(dialog.getByRole("button", { name: "导入 30 项" })).toBeDisabled();
    const grid = await dialog.locator(".table-row").evaluateAll((rows) => rows.map((row) =>
      [...row.children].map((node) => node.getBoundingClientRect().left),
    ));
    for (const line of grid.slice(1)) {
      line.forEach((x, i) => expect(Math.abs(grid[0][i] - x)).toBeLessThanOrEqual(1));
    }
    const viewport = dialog.locator(".import-list");
    expect(await viewport.evaluate((el) => el.clientWidth >= el.scrollWidth)).toBe(true);
    const header = dialog.locator(".table-head");
    const top = (await header.boundingBox())!.y;
    await viewport.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(dialog.locator(".entry").last()).toBeInViewport();
    expect(Math.abs((await header.boundingBox())!.y - top)).toBeLessThanOrEqual(1);
    await expect(dialog.locator("footer")).toBeInViewport();
    await dialog.getByRole("button", { name: "待处理 5" }).click();
    await expect(dialog.locator(".entry")).toHaveCount(5);
    expect(Math.abs((await header.boundingBox())!.y - top)).toBeLessThanOrEqual(1);
    expect(await viewport.evaluate((el) => el.scrollTop)).toBe(0);
    await audit(page, "导入问题清单");
    const trigger = dialog.getByRole("button", { name: /Collection.7z 的安装目标/ });
    await trigger.click();
    const search = page.getByRole("combobox", { name: "搜索安装目标" });
    await expect(search).toBeFocused();
    await expect(page.getByRole("option").first()).toContainText("黄泉");
    await audit(page, "导入目标列表");
    await search.fill("Fire");
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await search.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.click();
    await search.press("ArrowDown");
    await search.press("Enter");
    await expect(dialog.getByRole("button", { name: "待处理 4" })).toBeVisible();
    expect(Math.abs((await header.boundingBox())!.y - top)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "导入 Mod", exact: true }).first()).toBeFocused();
    expect(await page.evaluate(() => Reflect.get(window, "installed"))).toEqual([]);
  });
}

test("批量导入允许追加与纠正，确认后只安装已勾选的有效项", async ({ page }) => {
  await mockSources(page, 6);
  await page.getByRole("menuitem", { name: /批量导入/ }).click();
  const dialog = page.getByRole("dialog", { name: "批量导入" });
  await expect(dialog.getByText("将压缩包或文件夹拖到这里")).toBeVisible();
  await dialog.getByRole("button", { name: "添加压缩包" }).click();
  await dialog.getByRole("button", { name: "添加文件夹" }).click();
  await expect(dialog.getByText("已忽略 6 个重复来源")).toBeVisible();
  const password = dialog.getByLabel("Locked.zip 的密码");
  await password.fill("no");
  await password.press("Enter");
  await expect(dialog.getByText("密码不正确，请重新输入")).toBeVisible();
  await password.fill("test");
  await password.press("Enter");
  await expect(dialog.locator(".status").filter({ hasText: "可导入" })).toHaveCount(2);
  await dialog.getByRole("button", { name: /Unknown 的安装目标/ }).click();
  const search = page.getByRole("combobox");
  await search.fill("场景");
  await search.press("Enter");
  await dialog.getByRole("button", { name: "跳过待处理项" }).click();
  await dialog.getByRole("button", { name: "导入 3 项" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("已导入 3 项")).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "installed"))).toEqual([
    "C:/QA/Summer.zip/Firefly", "C:/QA/Unknown/scene", "C:/QA/Locked.zip/Firefly",
  ]);
  await page.getByRole("button", { name: "查看明细" }).click();
  await expect(page.locator(".lm-install-job")).toHaveCount(3);
  await page.getByRole("button", { name: "关闭批量导入结果" }).click();
  await expect(page.locator(".lm-install")).toHaveCount(0);
});

test("筛选后批量设置只影响可见勾选项，追加时定位同名来源", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const dialog = await openFiles(page, 16);
  await dialog.getByRole("button", { name: "待处理 5" }).click();
  const unknown = dialog.getByRole("checkbox", { name: "导入 Unknown" });
  await expect(unknown).toBeChecked();
  await unknown.click();
  await expect(unknown).toHaveCount(0);
  await dialog.getByRole("button", { name: "设置目标 (2)" }).click();
  const search = page.getByRole("combobox");
  await search.fill("场景");
  await search.press("Enter");
  await expect(dialog.locator(".entry")).toHaveCount(2);
  await dialog.getByRole("button", { name: "全部 16" }).click();
  await expect(dialog.locator(".target").filter({ hasText: "场景" })).toHaveCount(2);
  await expect(dialog.getByRole("button", { name: /Unknown 的安装目标，选择目标/ })).toBeDisabled();
  await dialog.getByRole("button", { name: "恢复识别" }).click();
  await expect(dialog.locator(".target").filter({ hasText: "场景" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "待处理 4" })).toBeVisible();
  await dialog.getByRole("button", { name: "已跳过 1" }).click();
  await page.evaluate(() => Reflect.set(window, "nextSources", ["C:/Other/Summer.zip"]));
  await dialog.getByRole("button", { name: "添加压缩包" }).click();
  await expect(dialog.getByRole("button", { name: "全部 17" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("checkbox", { name: "导入 Summer.zip，来自 C:/Other" })).toBeInViewport();
  await expect(dialog.getByRole("checkbox", { name: "导入 Summer.zip，来自 C:/QA" })).toBeChecked();
  await expect(dialog.locator(".status").filter({ hasText: "批内重名" })).toHaveCount(2);
  await expect(dialog.getByRole("checkbox", { name: "导入 Unknown" })).not.toBeChecked();
});

test("单项导入省略批量工具，取消不创建任务", async ({ page }) => {
  const dialog = await openFiles(page, 1);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "确认导入" })).toBeEnabled();
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => Reflect.get(window, "installed"))).toEqual([]);
});
