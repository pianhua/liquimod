import { render, screen, fireEvent, waitFor, within } from "@testing-library/svelte";
import { describe, it, expect, vi, beforeEach } from "vitest";
import Settings from "./Settings.svelte";
import { api, type SettingsStatusDto } from "$lib/api";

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
      checkXxmiUpdate: vi.fn(),
      getCorePackageStatus: vi.fn(),
      getSettingsStatus: vi.fn(),
      installCorePackage: vi.fn(),
      switchToManagedMigoto: vi.fn(),
      migrateModsFromOldMigoto: vi.fn(),
      getStorageInfo: vi.fn(),
      migrateStorage: vi.fn(),
      cleanupPreviousLibrary: vi.fn(),
      listGames: vi.fn(),
      switchGame: vi.fn(),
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

const localPackages = [
  { package: "SRMI", installed_version: "2.4.2", ready: true, missing_files: [], package_dir: "C:/mock/Packages/SRMI" },
  { package: "XXMI", installed_version: "1.4.6", ready: true, missing_files: [], package_dir: "C:/mock/Packages/XXMI" },
] satisfies Awaited<ReturnType<typeof api.getCorePackageStatus>>;

function makeStatus(cfg: typeof config): SettingsStatusDto {
  return {
    game_id: cfg.active_game, library_root: cfg.library_root, game_path_available: Boolean(cfg.game_exe), junction_supported: true,
    environment: { helper_ready: true, game_configured: Boolean(cfg.game_exe), loader_configured: false, mods_dir_configured: Boolean(cfg.mods_dir), checks: [], filesystem: "NTFS", deploy_strategy: null, defender_command: null },
    deployment: { configured: Boolean(cfg.mods_dir), strategy: null, filesystem: "NTFS", deployment_root: cfg.mods_dir, total_mods: 0, enabled_mods: 0, healthy_mods: 0, attention_mods: 0, pending_operations: 0 },
    unavailable_sources: [],
  };
}

function release(packageName: string, tag: string) {
  return { tag_name: tag, name: tag, body: "", package: packageName, published_at: null, download_url: null, asset_name: null, size_bytes: null };
}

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
    vi.mocked(api.repairDeployment).mockReset();
    vi.mocked(api.getSettingsStatus).mockReset().mockResolvedValue(makeStatus(config));
    vi.mocked(api.getCorePackageStatus).mockReset().mockResolvedValue(localPackages);
    vi.mocked(api.checkMigotoUpdate).mockReset().mockResolvedValue(release("SRMI", "v2.4.3"));
    vi.mocked(api.checkXxmiUpdate).mockReset().mockResolvedValue(release("XXMI", "v1.4.6"));
    vi.mocked(api.installCorePackage).mockReset().mockResolvedValue(config);
    vi.mocked(api.switchToManagedMigoto).mockReset().mockResolvedValue(config);
    vi.mocked(api.getLocalAssetVersion).mockReset().mockResolvedValue("v2026.08.18");
    vi.mocked(api.checkGameAssetsUpdate).mockReset().mockResolvedValue({
      has_update: true, local_version: "v2026.08.18", remote_version: "v2026.08.19",
    });
  });

  it("包含设计中的真实标签页且不含预览选项", () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    const names = screen.getAllByRole("tab").map((el) => el.textContent?.trim());
    expect(names).toEqual(["游戏配置", "运行组件", "诊断与维护", "Mod 与存储", "通用偏好", "连接与数据", "关于"]);
    expect(screen.queryByRole("tab", { name: "预览选项" })).toBeNull();
    expect(screen.queryByText("v0.1.0-beta.4")).toBeNull();
  });

  it("游戏准备情况突出下一步，运行入口在诊断与维护中", async () => {
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    expect(screen.getByRole("heading", { name: "配置游戏路径" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "自动查找游戏" })).toBeTruthy();
    await openTab("Mod 与存储");
    expect(screen.getByText("LiquiMod/Library")).toBeTruthy();
    expect(screen.getByText(/立即创建 Junction 部署到游戏/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重新关联入口" })).toBeNull();
    await openTab("诊断与维护");
    expect(screen.getByText("D:/game/Mods")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新关联入口" })).toBeTruthy();
  });

  it("加载并展示密码本", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("通用偏好");
    await screen.findByText("密码 1");
    expect(screen.queryByText("1234")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "显示已保存密码" }));
    expect(screen.getByText("1234")).toBeTruthy();
  });

  it("添加密码", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("通用偏好");
    await fireEvent.input(screen.getByPlaceholderText("添加解压密码…"), {
      target: { value: "abc" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "添加" }));
    expect(api.addPassword).toHaveBeenCalledWith("abc");
  });

  it("移除密码", async () => {
    render(Settings, { props: { config, onback: () => {}, onchanged: () => {} } });
    await openTab("通用偏好");
    await fireEvent.click(await screen.findByRole("button", { name: "移除第 1 条密码" }));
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
    await openTab("Mod 与存储");
    await fireEvent.click(screen.getByRole("switch", { name: "自动启用" }));
    expect(api.setAutoEnable).toHaveBeenCalledWith(true);
  });

  it("多 Mod 风险提示开关调用 setWarnMultipleMods", async () => {
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("通用偏好");
    await fireEvent.click(screen.getByRole("switch", { name: "多 Mod 风险提示" }));
    expect(api.setWarnMultipleMods).toHaveBeenCalledWith(false);
  });

  it("日志区加载并刷新", async () => {
    render(Settings, { props: { config: testConfig, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("诊断与维护");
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
    await openTab("连接与数据");
    await fireEvent.click(screen.getByText("检查数据更新"));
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
    await openTab("连接与数据");
    expect(screen.queryByRole("button", { name: "同步星铁数据" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "检查数据更新" }));
    await fireEvent.click(await screen.findByRole("button", { name: "同步星铁数据" }));
    expect(api.syncGameAssets).toHaveBeenCalled();
  });

  it("openTab 按 seq 切换标签页并可打开关于页", async () => {
    const { rerender } = render(Settings, {
      props: {
        config,
        onback: vi.fn(),
        onchanged: vi.fn(),
        openTab: { id: "通用偏好", seq: 1 },
      },
    });
    await waitFor(() => expect(screen.getByText("密码 1")).toBeTruthy());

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
    await openTab("诊断与维护");
    await fireEvent.click(screen.getByRole("button", { name: /前往诊断/ }));
    expect(ondiagnose).toHaveBeenCalledTimes(1);
  });

  it("未传入回调时不显示诊断中心与工作模式行", async () => {
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    expect(screen.queryByRole("button", { name: /前往诊断/ })).toBeNull();
    await openTab("游戏配置");
    expect(screen.queryByText("工作模式")).toBeNull();
  });

  it("工作模式行可切换模式，游戏运行中禁用", async () => {
    const onworkmode = vi.fn();
    const { rerender } = render(Settings, {
      props: { config, onback: vi.fn(), onchanged: vi.fn(), onworkmode },
    });
    await openTab("游戏配置");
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
    await openTab("Mod 与存储");
    const trigger = await screen.findByRole("button", { name: "清理旧仓库" });
    await fireEvent.click(trigger);
    expect(screen.getAllByText("D:/old/Library").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/不会影响当前仓库/)).toBeTruthy();
    expect(api.cleanupPreviousLibrary).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "删除旧仓库" }));
    await waitFor(() => expect(api.cleanupPreviousLibrary).toHaveBeenCalledTimes(1));
  });

  it("只在对应组件显示可用更新，确认版本后才执行安装", async () => {
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("运行组件");
    await fireEvent.click(screen.getByRole("button", { name: "检查组件更新" }));
    const srmi = within(screen.getByRole("article", { name: "SRMI 组件" }));
    const xxmi = within(screen.getByRole("article", { name: "XXMI 组件" }));
    expect(await xxmi.findByText("已是最新版本")).toBeTruthy();
    expect(xxmi.queryByRole("button", { name: /更新到/ })).toBeNull();
    await fireEvent.click(await srmi.findByRole("button", { name: "更新到 v2.4.3" }));
    expect(screen.getByRole("dialog", { name: "更新 SRMI v2.4.3" })).toBeTruthy();
    expect(api.installCorePackage).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "确认下载安装" }));
    expect(api.installCorePackage).toHaveBeenCalledWith(expect.objectContaining({ game: "hsr", package: "SRMI", tag: "v2.4.3" }));
    expect(await srmi.findByText("已安装 v2.4.3，签名校验通过。")).toBeTruthy();
  });

  it("组件文件缺失时提供重装，另一组件检查失败不隐藏本地状态", async () => {
    vi.mocked(api.getCorePackageStatus).mockResolvedValue([
      { ...localPackages[0], ready: false, missing_files: ["Core/SRMI/main.ini"] },
      localPackages[1],
    ]);
    vi.mocked(api.checkXxmiUpdate).mockRejectedValue(new Error("网络不可用"));
    render(Settings, { props: { config, onback: vi.fn(), onchanged: vi.fn() } });
    await openTab("运行组件");
    await fireEvent.click(screen.getByRole("button", { name: "检查组件更新" }));
    const xxmi = within(screen.getByRole("article", { name: "XXMI 组件" }));
    expect(await xxmi.findByText(/网络不可用/)).toBeTruthy();
    expect(xxmi.getByText("文件齐全")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "重新安装 SRMI" }));
    expect(screen.getByRole("dialog", { name: "重新安装 SRMI v2.4.3" })).toBeTruthy();
    expect(api.installCorePackage).not.toHaveBeenCalled();
  });

  it("游戏启动后关闭组件确认，仍允许查询远端版本", async () => {
    const props = { config, onback: vi.fn(), onchanged: vi.fn() };
    const { rerender } = render(Settings, { props });
    await openTab("运行组件");
    await fireEvent.click(screen.getByRole("button", { name: "检查组件更新" }));
    await fireEvent.click(await screen.findByRole("button", { name: "更新到 v2.4.3" }));
    await rerender({ ...props, gameRunning: true });
    expect(screen.queryByRole("dialog", { name: "更新 SRMI v2.4.3" })).toBeNull();
    expect(screen.getByRole("button", { name: "更新到 v2.4.3" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "检查组件更新" })).toBeEnabled();
    expect(api.installCorePackage).not.toHaveBeenCalled();
  });

  it("切换游戏前弹窗确认，成功后调用 switchGame 并通知父级", async () => {
    const onchanged = vi.fn();
    const ongamechanged = vi.fn();
    render(Settings, {
      props: { config, onback: vi.fn(), onchanged, ongamechanged },
    });
    await openTab("游戏配置");
    const trigger = screen.getByRole("button", { name: "切换游戏，当前为崩坏：星穹铁道 · SRMI 游戏核心" });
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
    await openTab("游戏配置");
    const btn = screen.getByRole("button", { name: "切换游戏，当前为崩坏：星穹铁道 · SRMI 游戏核心" }) as HTMLButtonElement;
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
    await openTab("Mod 与存储");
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
    await openTab("Mod 与存储");
    await openTab("诊断与维护");
    const entry = screen.getByRole("button", { name: "重新关联入口" }) as HTMLButtonElement;
    expect(entry.disabled).toBe(true);
    expect(entry.getAttribute("title")).toContain("游戏运行中");
    await openTab("Mod 与存储");
    const migrate = screen.getByRole("button", { name: "迁移旧版 Mod" }) as HTMLButtonElement;
    expect(migrate.disabled).toBe(true);
    expect(migrate.getAttribute("title")).toContain("游戏运行中");
    await fireEvent.click(entry);
    await fireEvent.click(migrate);
    expect(api.migrateModsFromOldMigoto).not.toHaveBeenCalled();
  });

  it("从准备状态进入诊断部署，设置不直接对账", async () => {
    const configured = { ...config, game_exe: "D:/Game/StarRail.exe" };
    const snapshot = makeStatus(configured);
    snapshot.deployment.attention_mods = 2;
    vi.mocked(api.getSettingsStatus).mockResolvedValue(snapshot);
    const ondiagnose = vi.fn();
    render(Settings, { props: { config: configured, onback: vi.fn(), onchanged: vi.fn(), ondiagnose } });
    await fireEvent.click(await screen.findByRole("button", { name: "查看部署问题" }));
    expect(ondiagnose).toHaveBeenCalledWith("deployment");
    expect(api.repairDeployment).not.toHaveBeenCalled();
  });

  it("原神配置展示 GIMI 与同步原神数据入口", async () => {
    render(Settings, {
      props: {
        config: { ...config, active_game: "genshin" },
        onback: vi.fn(),
        onchanged: vi.fn(),
      },
    });
    await openTab("运行组件");
    expect(screen.getByRole("article", { name: "GIMI 组件" })).toBeTruthy();
    await openTab("连接与数据");
    expect(screen.getByText("原神 角色与武器数据")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "检查数据更新" }));
    expect(await screen.findByRole("button", { name: "同步原神数据" })).toBeTruthy();
  });
});
