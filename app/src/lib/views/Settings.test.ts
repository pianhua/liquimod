import { render, screen, fireEvent, waitFor } from "@testing-library/svelte";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Settings from "./Settings.svelte";
import { api } from "$lib/api";

vi.mock("$lib/api", async (importOriginal) => {
  const orig = await importOriginal<typeof import("$lib/api")>();
  return {
    ...orig,
    api: {
      ...orig.api,
      listPasswords: vi.fn(),
      addPassword: vi.fn(),
      removePassword: vi.fn(),
      setAutoEnable: vi.fn(),
      setWarnMultipleMods: vi.fn(),
      readLog: vi.fn(),
      getLocalAssetVersion: vi.fn(),
      checkGameAssetsUpdate: vi.fn(),
      syncGameAssets: vi.fn(),
      checkMigotoUpdate: vi.fn(),
      installMigotoUpdate: vi.fn(),
      migrateModsFromOldMigoto: vi.fn(),
      getStorageInfo: vi.fn(),
      migrateStorage: vi.fn(),
      cleanupPreviousLibrary: vi.fn(),
      listGames: vi.fn(),
      switchGame: vi.fn(),
      installGimiUpdate: vi.fn(),
      listAllMods: vi.fn(),
      removeModSource: vi.fn(),
      repairDeployment: vi.fn(),
    },
    isTauri: () => false,
  };
});

const config: import("$lib/api").ConfigDto = {
  active_game: "hsr",
  storage_root: "C:/mock",
  library_root: "C:/mock/Library",
  previous_library_root: null,
  mods_dir: "D:/game/Mods",
  mod_sources: [],
  auto_enable: false,
  warn_multiple_mods: true,
  theme: "auto",
  character_category_name: "角色",
  game_exe: null,
  loader_exe: null,
  work_mode: "play",
  injection_delay_ms: 500,
  github_token: "",
  github_mirror: "",
  migoto_version: "v2.4.2",
};
const testConfig: import("$lib/api").ConfigDto = {
  active_game: "hsr",
  storage_root: "C:/",
  library_root: "C:/L",
  previous_library_root: null,
  mods_dir: null,
  mod_sources: [],
  auto_enable: false,
  warn_multiple_mods: true,
  theme: "auto",
  character_category_name: "角色",
  game_exe: null,
  loader_exe: null,
  work_mode: "play",
  injection_delay_ms: 500,
  github_token: "",
  github_mirror: "",
  migoto_version: "v2.4.2",
};

async function openTab(name: string) {
  await fireEvent.click(screen.getByRole("tab", { name }));
}

describe("Settings", () => {
  beforeEach(() => {
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.setAttribute("open", "");
      };
      HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
        this.removeAttribute("open");
        this.dispatchEvent(new Event("close"));
      };
    }
    vi.mocked(api.listPasswords).mockResolvedValue(["1234"]);
    vi.mocked(api.getStorageInfo).mockResolvedValue({
      storage_root: "C:/mock",
      library_root: "C:/mock/Library",
      previous_library_root: "D:/old/Library",
      files: 3,
      bytes: 1024,
      available_bytes: 2048,
      recommended_root: "C:/mock",
    });
    vi.mocked(api.migrateStorage).mockResolvedValue({
      storage_root: "D:/new",
      library_root: "D:/new/Library",
      copied_files: 3,
      copied_bytes: 1024,
      managed_migoto_migrated: false,
      deployment_warning: null,
    });
    vi.mocked(api.cleanupPreviousLibrary).mockResolvedValue(2048);
    vi.mocked(api.addPassword).mockResolvedValue(undefined);
    vi.mocked(api.removePassword).mockResolvedValue(undefined);
    vi.mocked(api.setAutoEnable).mockResolvedValue(testConfig);
    vi.mocked(api.setWarnMultipleMods).mockResolvedValue(testConfig);
    vi.mocked(api.listGames).mockResolvedValue([
      { id: "hsr", display_name: "崩坏：星穹铁道", core_package: "SRMI", asset_key: "Honkai", process_names: ["StarRail.exe"] },
      { id: "genshin", display_name: "原神", core_package: "GIMI", asset_key: "Genshin", process_names: ["GenshinImpact.exe", "YuanShen.exe"] },
    ]);
    vi.mocked(api.switchGame).mockResolvedValue({ ...testConfig, active_game: "genshin" });
    vi.mocked(api.switchGame).mockClear();
    vi.mocked(api.readLog).mockResolvedValue("2026-08-18T10:00:00 INFO hello log");
    vi.mocked(api.readLog).mockClear();
    vi.mocked(api.setAutoEnable).mockClear();
    vi.mocked(api.setWarnMultipleMods).mockClear();
    vi.mocked(api.listAllMods).mockReset().mockResolvedValue([]);
    vi.mocked(api.removeModSource).mockReset().mockResolvedValue(testConfig);
    vi.mocked(api.repairDeployment).mockReset().mockResolvedValue({
      attempted_mods: 0,
      repaired_mods: 0,
      remaining_attention: 0,
      pending_operations: 0,
    });
  });

  it("包含设计中的真实标签页且不含预览选项", () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    const names = screen.getAllByRole("tab").map((el) => el.textContent?.trim());
    expect(names).toEqual(["通用", "游戏与核心", "存储与外部源", "更新与网络", "解压密码", "关于"]);
    expect(screen.queryByRole("tab", { name: "预览选项" })).toBeNull();
    expect(screen.queryByText("v0.1.0-beta.4")).toBeNull();
  });

  it("文案与部署实现一致且不重复本地运行时入口", async () => {
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    expect(screen.getByText(/立即创建 Junction 部署到游戏/)).toBeTruthy();
    await openTab("游戏与核心");
    expect(screen.getByText(/默认 0 ms/)).toBeTruthy();
    await openTab("存储与外部源");
    expect(screen.queryByText("本地运行时")).toBeNull();
    expect(screen.queryByRole("button", { name: "初始化本地运行时" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "修复入口" })).toHaveLength(1);
  });

  it("显示目录配置", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("存储与外部源");
    expect(screen.getByText("LiquiMod/Library")).toBeTruthy();
    expect(screen.getByText("D:/game/Mods")).toBeTruthy();
  });

  it("加载并展示密码本", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("解压密码");
    await waitFor(() => expect(screen.getByText("1234")).toBeTruthy());
  });

  it("添加密码", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("解压密码");
    await fireEvent.input(screen.getByPlaceholderText("添加解压密码…"), {
      target: { value: "abc" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(api.addPassword).toHaveBeenCalledWith("abc");
  });

  it("移除密码", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("解压密码");
    await waitFor(() => screen.getByText("1234"));
    await fireEvent.click(screen.getByLabelText("移除密码 1234"));
    expect(api.removePassword).toHaveBeenCalledWith("1234");
  });

  it("返回回调", async () => {
    const onback = vi.fn();
    render(Settings, { props: { config, onback, onchanged: () => {} } });
    await fireEvent.click(screen.getByRole("button", { name: /返回/ }));
    expect(onback).toHaveBeenCalled();
  });

  it("自动启用开关调用 setAutoEnable", async () => {
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await fireEvent.click(screen.getByRole("switch", { name: "自动启用" }));
    expect(api.setAutoEnable).toHaveBeenCalledWith(true);
  });

  it("多 Mod 风险提示开关调用 setWarnMultipleMods", async () => {
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await fireEvent.click(screen.getByRole("switch", { name: "多 Mod 风险提示" }));
    expect(api.setWarnMultipleMods).toHaveBeenCalledWith(false);
  });

  it("日志区加载并刷新", async () => {
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("游戏与核心");
    await waitFor(() => screen.getByText(/hello log/));
    await fireEvent.click(screen.getByText("刷新"));
    expect(api.readLog).toHaveBeenCalledTimes(2);
  });

  it("点击检查更新调用 checkGameAssetsUpdate", async () => {
    vi.mocked(api.checkGameAssetsUpdate).mockResolvedValue({
      has_update: false,
      remote_version: "v2026.08.19",
      local_version: "v2026.08.19",
    });
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("更新与网络");
    await fireEvent.click(screen.getByText("检查更新"));
    expect(api.checkGameAssetsUpdate).toHaveBeenCalled();
  });

  it("点击同步星铁数据调用 syncGameAssets", async () => {
    vi.mocked(api.syncGameAssets).mockResolvedValue({
      success: true,
      message: "同步成功",
      version: "v2026.08.19",
      downloaded_count: 5,
      deleted_count: 0,
    });
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("更新与网络");
    await fireEvent.click(screen.getByText("同步星铁数据"));
    expect(api.syncGameAssets).toHaveBeenCalled();
  });

  it("openTab 按 seq 切换标签页并可打开关于页", async () => {
    const { rerender } = render(Settings, {
      props: {
        config,
        onback: vi.fn(),
        onchanged: vi.fn(),
        openTab: { id: "解压密码", seq: 1 },
      },
    });
    await waitFor(() => expect(screen.getByText("1234")).toBeTruthy());

    await rerender({
      config,
      onback: vi.fn(),
      onchanged: vi.fn(),
      openTab: { id: "关于", seq: 2 },
    });
    await waitFor(() => expect(screen.getByText("小涟")).toBeTruthy());
    expect(screen.queryByText("v0.1.0-beta.4")).toBeNull();
  });

  it("传入 ondiagnose 时显示诊断中心快捷行", async () => {
    const ondiagnose = vi.fn();
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn(), ondiagnose } });
    await fireEvent.click(screen.getByRole("button", { name: /前往诊断/ }));
    expect(ondiagnose).toHaveBeenCalledTimes(1);
  });

  it("未传入回调时不显示诊断中心与工作模式行", async () => {
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    expect(screen.queryByRole("button", { name: /前往诊断/ })).toBeNull();
    await openTab("游戏与核心");
    expect(screen.queryByText("工作模式")).toBeNull();
  });

  it("工作模式行可切换模式，游戏运行中禁用", async () => {
    const onworkmode = vi.fn();
    const { rerender } = render(Settings, {
      props: { config, onback: vi.fn(), onchanged: vi.fn(), onworkmode },
    });
    await openTab("游戏与核心");
    await fireEvent.click(screen.getByRole("button", { name: /游玩模式/ }));
    await fireEvent.click(screen.getByRole("menuitemradio", { name: "抓取模式" }));
    expect(onworkmode).toHaveBeenCalledWith("dev");

    await rerender({
      config,
      onback: vi.fn(),
      onchanged: vi.fn(),
      onworkmode,
      gameRunning: true,
    });
    const trigger = screen.getByRole("button", { name: /游玩模式/ }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    expect(trigger.getAttribute("title")).toContain("游戏运行中");
  });

  it("清理旧仓库前显示应用内确认并保留路径说明", async () => {
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("存储与外部源");
    const trigger = await screen.findByRole("button", { name: "清理旧仓库" });
    await fireEvent.click(trigger);
    expect(screen.getAllByText("D:/old/Library").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/不会影响当前仓库/)).toBeTruthy();
    expect(api.cleanupPreviousLibrary).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "删除旧仓库" }));
    await waitFor(() => expect(api.cleanupPreviousLibrary).toHaveBeenCalledTimes(1));
  });

  it("每个设置标签页至多保留一个主按钮", async () => {
    const { container } = render(Settings, {
      props: { config, onback: vi.fn(), onchanged: vi.fn() },
    });
    for (const name of ["通用", "游戏与核心", "存储与外部源", "更新与网络", "解压密码"]) {
      await openTab(name);
      expect(container.querySelectorAll(".lm-sheet .lm-primary").length).toBeLessThanOrEqual(1);
    }
    await openTab("更新与网络");
    expect(screen.getByRole("button", { name: "同步星铁数据" }).className).toContain("lm-primary");
    expect(screen.getByRole("button", { name: "保存加速配置" }).className).toContain("lm-outline");
  });

  it("切换游戏前弹窗确认，成功后调用 switchGame 并通知父级", async () => {
    const onchanged = vi.fn();
    const ongamechanged = vi.fn();
    render(Settings, {
      props: { config, onback: vi.fn(), onchanged, ongamechanged },
    });
    await openTab("游戏与核心");
    const trigger = screen.getByRole("button", { name: "切换游戏，当前为崩坏：星穹铁道" });
    trigger.focus();
    await fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const current = await screen.findByRole("menuitemradio", { name: /崩坏：星穹铁道/, checked: true });
    expect(current).toHaveFocus();
    await fireEvent.keyDown(current, { key: "ArrowDown" });
    const next = screen.getByRole("menuitemradio", { name: /原神.*GIMI/ });
    expect(next).toHaveFocus();
    await fireEvent.click(next);
    expect(await screen.findByText("切换到《原神》")).toBeTruthy();
    expect(screen.getByText("切换后将使用《原神》独立的 Mod 仓库、3Dmigoto 工作区与 GIMI 核心套件。")).toBeTruthy();
    expect(api.switchGame).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "切换游戏" }));
    await waitFor(() => expect(api.switchGame).toHaveBeenCalledWith("genshin"));
    expect(ongamechanged).toHaveBeenCalledTimes(1);
    expect(onchanged).toHaveBeenCalledTimes(1);
  });

  it("游戏运行中禁用切换游戏按钮", async () => {
    render(Settings, {
      props: { config, onback: vi.fn(), onchanged: vi.fn(), gameRunning: true },
    });
    await openTab("游戏与核心");
    const btn = screen.getByRole("button", { name: "切换游戏，当前为崩坏：星穹铁道" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn).toHaveAccessibleDescription("游戏运行中，退出后可切换游戏。");
  });

  it("解除外部 Mod 源前确认并统计受影响数量", async () => {
    vi.mocked(api.listAllMods).mockResolvedValue([
      {
        id: 1,
        name: "Ext A",
        enabled: false,
        installed_at: 1,
        thumb: null,
        size_bytes: 0,
        file_count: 0,
        path: "D:/External/ExtA",
        category_id: null,
        note: null,
        cover_image: null,
        storage_kind: "external",
      },
      {
        id: 2,
        name: "Ext B",
        enabled: false,
        installed_at: 1,
        thumb: null,
        size_bytes: 0,
        file_count: 0,
        path: "\\\\?\\D:\\External\\ExtB",
        category_id: null,
        note: null,
        cover_image: null,
        storage_kind: "external",
      },
      {
        id: 3,
        name: "Ext Other",
        enabled: false,
        installed_at: 1,
        thumb: null,
        size_bytes: 0,
        file_count: 0,
        path: "E:/Other/ExtC",
        category_id: null,
        note: null,
        cover_image: null,
        storage_kind: "external",
      },
      {
        id: 4,
        name: "Managed",
        enabled: false,
        installed_at: 1,
        thumb: null,
        size_bytes: 0,
        file_count: 0,
        path: "D:/External/Managed",
        category_id: null,
        note: null,
        cover_image: null,
        storage_kind: "managed",
      },
    ]);
    render(Settings, {
      props: {
        config: { ...config, mod_sources: ["D:/External"] },
        onback: vi.fn(),
        onchanged: vi.fn(),
      },
    });
    await openTab("存储与外部源");
    await fireEvent.click(await screen.findByRole("button", { name: "解除外部 Mod 源 D:/External" }));
    expect(api.removeModSource).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText(/该源下有 2 个外部 Mod 将受影响/)).toBeTruthy());
    expect(screen.getByText(/源文件不会删除，但该源下外部 Mod 的索引、分类与备注将被移除/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "解除连接" }));
    await waitFor(() => expect(api.removeModSource).toHaveBeenCalledWith("D:/External"));
  });

  it("游戏运行中禁用初始化/修复入口与迁移旧版 Mod", async () => {
    render(Settings, {
      props: { config, onback: vi.fn(), onchanged: vi.fn(), gameRunning: true },
    });
    await openTab("存储与外部源");
    const entry = screen.getByRole("button", { name: "修复入口" }) as HTMLButtonElement;
    expect(entry.disabled).toBe(true);
    expect(entry.getAttribute("title")).toContain("游戏运行中");
    const migrate = screen.getByRole("button", { name: "迁移旧版 Mod" }) as HTMLButtonElement;
    expect(migrate.disabled).toBe(true);
    expect(migrate.getAttribute("title")).toContain("游戏运行中");
    await fireEvent.click(entry);
    await fireEvent.click(migrate);
    expect(api.migrateModsFromOldMigoto).not.toHaveBeenCalled();
  });

  it("修复 Mod 部署前确认并按结果分级展示", async () => {
    vi.mocked(api.repairDeployment).mockResolvedValue({
      attempted_mods: 3,
      repaired_mods: 1,
      remaining_attention: 2,
      pending_operations: 1,
    });
    const onchanged = vi.fn();
    render(Settings, { props: { config, onback: vi.fn(), onchanged } });
    await openTab("游戏与核心");
    const repairBtn = screen.getByRole("button", { name: "修复 Mod 部署" }) as HTMLButtonElement;
    await waitFor(() => expect(repairBtn.disabled).toBe(false));
    await fireEvent.click(repairBtn);
    expect(api.repairDeployment).not.toHaveBeenCalled();
    expect(screen.getByText(/将按数据库中的启用状态重新对账/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "确认修复" }));
    await waitFor(() => expect(api.repairDeployment).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("部署仍有待处理项")).toBeTruthy();
    expect(screen.getByText(/仍需关注 2 个/)).toBeTruthy();
    expect(screen.getByText(/待处理操作 1 个/)).toBeTruthy();
    expect(onchanged).toHaveBeenCalled();
  });

  it("原神配置展示 GIMI 与同步原神数据入口", async () => {
    render(Settings, {
      props: {
        config: { ...config, active_game: "genshin" },
        onback: vi.fn(),
        onchanged: vi.fn(),
      },
    });
    await openTab("游戏与核心");
    expect(screen.getByRole("button", { name: "检查 GIMI 更新" })).toBeTruthy();
    await openTab("更新与网络");
    expect(screen.getByText("原神 角色与武器数据")).toBeTruthy();
    expect(screen.getByRole("button", { name: "同步原神数据" })).toBeTruthy();
  });
});
