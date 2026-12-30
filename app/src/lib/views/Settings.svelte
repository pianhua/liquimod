<script lang="ts">
  import { assetKeys, builtInGames, gameCores, gameNames, gamePrograms, normalizeGame, supportsRuntime } from "$lib/games";
  import DesktopOptions from "$lib/desktop/Options.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import {
    api,
    isTauri,
    type ConfigDto,
    type SettingsStatusDto,
    type AssetUpdateCheckResultDto,
    type AssetSyncProgressDto,
    type StorageInfoDto,
    type CorePackageStatusDto,
    type GameInfoDto,
    type ModDto,
  } from "$lib/api";
  import { resolveAppearance, type Appearance, type ThemeChoice } from "$lib/theme";
  import ThemePicker from "$lib/components/ThemePicker.svelte";
  import ShortcutReference from "$lib/components/ShortcutReference.svelte";
  import { toast, toastError } from "$lib/toast.svelte";
  import { open } from "@tauri-apps/plugin-dialog";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import CorePackages from "./CorePackages.svelte";
  import AboutPanel from "$lib/components/AboutPanel.svelte";
  import MenuPopover, { type MenuOption } from "$lib/components/MenuPopover.svelte";
  import {
    IconSliders,
    IconGamepad,
    IconFolder,
    IconFolderOpen,
    IconRefresh,
    IconSparkles,
    IconSearch,
    IconClose,
    IconCheckCircle,
    IconAlertTriangle,
    IconInfo,
    IconChevronDown,
    IconChevronRight,
    IconPackage,
    IconWrench,
  } from "$lib/components/icons";

  const appearances: Appearance[] = ["classic", "glass"];
  type TabId = "游戏配置" | "运行组件" | "诊断与维护" | "Mod 与存储" | "通用偏好" | "连接与数据" | "关于";
  const allGroups: { label: string; items: { id: TabId; icon: typeof IconSliders; tint: string }[] }[] = [
    { label: "当前游戏", items: [
      { id: "游戏配置", icon: IconGamepad, tint: "#007d71" },
      { id: "运行组件", icon: IconPackage, tint: "#6158c8" },
      { id: "诊断与维护", icon: IconWrench, tint: "#626774" },
    ] },
    { label: "Mod 管理", items: [{ id: "Mod 与存储", icon: IconFolder, tint: "#2477d4" }] },
    { label: "应用", items: [
      { id: "通用偏好", icon: IconSliders, tint: "#616875" },
      { id: "连接与数据", icon: IconRefresh, tint: "#168356" },
      { id: "关于", icon: IconSparkles, tint: "#b2661f" },
    ] },
  ];


  let {
    config,
    onback,
    onchanged,
    openTab,
    ondiagnose,
    onworkmode,
    ongamechanged,
    onpicktheme,
    onpickappearance,
    themePending = false,
    gameRunning = false,
  }: {
    config: ConfigDto | null;
    onback: () => void;
    onchanged: () => void | Promise<void>;
    /** 可选：外部请求切换到指定标签页（id 为中文标签名，seq 变化时生效）。 */
    openTab?: { id: string; seq: number };
    /** 可选：前往诊断中心；未提供时不显示该行。 */
    ondiagnose?: (section?: "environment" | "deployment") => void;
    /** 可选：切换工作模式；未提供时不显示该行。 */
    onworkmode?: (mode: "play" | "dev") => void;
    /** 可选：切换游戏成功后通知父级重置会话内视图状态。 */
    ongamechanged?: () => void;
    onpicktheme?: (theme: ThemeChoice) => void;
    onpickappearance?: (appearance: Appearance) => void;
    themePending?: boolean;
    /** 游戏运行中：工作模式行与游戏切换禁用。 */
    gameRunning?: boolean;
  } = $props();

  const fallbackGames: GameInfoDto[] = builtInGames;

  let activeTab = $state<TabId>("游戏配置");
  let games = $state<GameInfoDto[]>([]);
  let switchingGame = $state(false);
  let switchConfirmGame = $state<GameInfoDto | null>(null);
  let switchConfirmOpen = $state(false);
  let settingsScroll = $state<HTMLDivElement | null>(null);
  let gameMenuAnchor = $state<HTMLButtonElement | null>(null);
  let gameMenuOpen = $state(false);
  let gameMenuScrollTop = 0;

  const activeGameId = $derived(normalizeGame(config?.active_game));
  const resourceOnly = $derived(!supportsRuntime(activeGameId));
  const tabGroups = $derived(resourceOnly ? allGroups.map((g) => ({
    ...g, items: g.items.filter((t) => t.id !== "运行组件"),
  })) : allGroups);
  const tabs = $derived(tabGroups.flatMap((group) => group.items));
  $effect(() => {
    if (resourceOnly && activeTab === "运行组件") activeTab = "游戏配置";
  });
  const gameList = $derived(games.length ? games : fallbackGames);
  const activeGame = $derived(gameList.find((g) => g.id === activeGameId) ?? fallbackGames.find((g) => g.id === activeGameId)!);
  const coreName = $derived(gameCores[activeGameId]);
  const modeLabel = $derived(resourceOnly ? "仅管理资源" : coreName + " 游戏核心");
  const assetGameLabel = $derived(activeGameId === "hsr" ? "星铁" : gameNames[activeGameId]);
  const assetSectionTitle = $derived(gameNames[activeGameId] + (activeGameId === "genshin" ? " 角色与武器数据" : " 角色数据"));
  const assetSyncLabel = $derived("同步" + assetGameLabel + "数据");
  const gameExeHint = $derived(gamePrograms[activeGameId].join(" 或 "));
  const gameMenuOptions = $derived.by((): MenuOption[] => gameList.map((game) => ({
    id: game.id,
    label: game.display_name,
    detail: supportsRuntime(game.id) ? `${game.core_package} 游戏核心` : "独立仓库 · 仅管理资源",
    chosen: game.id === activeGameId,
    action: () => requestSwitchGame(game),
  })));

  let modeAnchor = $state<HTMLElement | null>(null);
  let modeMenuOpen = $state(false);

  const modeOptions = $derived.by((): MenuOption[] => [
    {
      id: "play",
      label: "游玩模式",
      chosen: (config?.work_mode ?? "play") === "play",
      action: () => onworkmode?.("play"),
    },
    {
      id: "dev",
      label: "抓取模式",
      chosen: config?.work_mode === "dev",
      action: () => onworkmode?.("dev"),
    },
  ]);

  function openModeMenu(el: HTMLElement) {
    if (modeMenuOpen && modeAnchor === el) {
      modeMenuOpen = false;
      return;
    }
    modeAnchor = el;
    modeMenuOpen = true;
  }

  function closeGameMenu() {
    gameMenuOpen = false;
    if (activeTab === "游戏配置" && !gameSwitchLocked) {
      gameMenuAnchor?.focus({ preventScroll: true });
    }
  }

  function openGameMenu() {
    gameMenuScrollTop = settingsScroll?.scrollTop ?? 0;
    gameMenuOpen = true;
  }

  $effect(() => {
    if (activeTab !== "游戏配置" || gameSwitchLocked) gameMenuOpen = false;
  });

  $effect(() => {
    const req = openTab;
    if (!req) return;
    void req.seq;
    if (tabs.some((t) => t.id === req.id)) {
      activeTab = req.id as TabId;
    }
  });

  let passwords = $state<string[]>([]);
  let newPassword = $state("");
  let showPasswords = $state(false);
  let busy = $state(false);
  let logText = $state("");
  let settingsStatus = $state<SettingsStatusDto | null>(null);
  let settingsStatusError = $state("");
  const diagStatus = $derived(settingsStatus?.environment ?? null);
  const scopeKey = $derived(`${activeGameId}:${config?.library_root ?? ""}`);
  let scopeSeq = 0;
  let statusSeq = 0;
  let assetUpdate = $state<AssetUpdateCheckResultDto | null>(null);
  let assetNotice = $state<{ text: string; error: boolean } | null>(null);
  let pathNotice = $state("");
  let initConfirmOpen = $state(false);
  let localAssetVersion = $state<string | null>(null);
  let syncing = $state(false);
  let checkingUpdate = $state(false);
  let syncProgress = $state<AssetSyncProgressDto | null>(null);
  let detectingGame = $state(false);
  let storageInfo = $state<StorageInfoDto | null>(null);
  let storageBusy = $state(false);
  let coreStatuses = $state<CorePackageStatusDto[] | null>(null);
  let coreStatusError = $state("");
  let coreBusy = $state(false);
  let coreStatusSeq = 0;
  let sourceBusy = $state(false);
  const runtimeLocked = $derived(gameRunning || coreBusy || switchingGame || storageBusy);
  const scopeBusy = $derived(runtimeLocked || sourceBusy || syncing || detectingGame || checkingUpdate);
  const gameSwitchLocked = $derived(scopeBusy);
  const overviewState = $derived.by(() => {
    if (gameRunning) return "running";
    if (!config || switchingGame) return "loading";
    if (!config.game_exe || settingsStatus?.game_path_available === false) return "path";
    if (coreStatusError) return "component-error";
    if (coreStatuses?.some((status) => !status.ready)) return "components";
    if (!config.mods_dir || diagStatus?.checks.some((check) => check.id === "mods_dir" && check.state === "fail")) return "entry";
    if (settingsStatusError) return "error";
    if (!settingsStatus || !coreStatuses) return "loading";
    if (!settingsStatus.junction_supported) return "volume";
    if (settingsStatus.deployment.attention_mods || settingsStatus.deployment.pending_operations) return "deployment";
    if (diagStatus?.checks.some((check) => check.state !== "pass")) return "diagnostics";
    if (![coreName, "XXMI"].every((pkg) => coreStatuses?.some((status) => status.package === pkg && status.ready))) return "component-error";
    return "ready";
  });
  const overviewText = $derived({
    running: { title: "游戏正在运行", detail: "可以查看配置和检查更新。退出游戏后可安装组件、修复部署和迁移数据。" },
    loading: { title: "正在读取运行准备情况…", detail: "正在检查游戏路径、组件和部署状态。" },
    path: { title: "配置游戏路径", detail: "LiquiMod 可以查找本机已安装的游戏。" },
    components: { title: "运行组件不完整", detail: "打开运行组件，查看需要安装或重新安装的套件。" },
    "component-error": { title: "未能确认组件状态", detail: "打开运行组件，重新读取本地文件状态。" },
    entry: { title: "运行入口需要配置", detail: "在诊断与维护中为当前游戏关联 3Dmigoto Mods 目录。" },
    volume: { title: "存储位置不支持部署", detail: "数据仓库和 Mods 目录需位于同一 NTFS 或 ReFS 卷。" },
    deployment: { title: "Mod 部署有待处理项", detail: `${settingsStatus?.deployment.attention_mods ?? 0} 个 Mod 待处理 · ${settingsStatus?.deployment.pending_operations ?? 0} 项待恢复操作` },
    error: { title: "无法读取运行状态", detail: settingsStatusError },
    diagnostics: { title: "运行检查有待确认项", detail: "打开诊断与维护，查看运行入口和环境检查。" },
    ready: { title: "已满足启动前配置要求", detail: "游戏路径、组件及 Mod 部署的当前检查已通过。" },
  }[overviewState]);
  let migrateTarget = $state<string | null>(null);
  let migrateConfirmOpen = $state(false);
  let migrateWarning = $state<string | null>(null);
  let cleanupConfirmOpen = $state(false);
  let removeSourceTarget = $state<string | null>(null);
  let removeSourceConfirmOpen = $state(false);
  let removeSourceAffected = $state<number | null>(null);
  let removeSourceCounting = $state(false);
  let migrateOldFailure = $state<{ failed: number; errors: string[] } | null>(null);
  let disposed = false;
  let syncProgressTimer: ReturnType<typeof setTimeout> | undefined;

  async function refreshSettingsStatus() {
    const seq = ++statusSeq;
    const key = scopeKey;
    settingsStatusError = "";
    try {
      const status = await api.getSettingsStatus();
      if (disposed || seq !== statusSeq || key !== scopeKey) return;
      if (status.game_id !== activeGameId || status.library_root !== config?.library_root) return;
      settingsStatus = status;
    } catch (error) {
      if (!disposed && seq === statusSeq && key === scopeKey) {
        settingsStatus = null;
        settingsStatusError = String(error);
      }
    }
  }

  async function refreshCoreStatuses() {
    const seq = ++coreStatusSeq;
    const key = scopeKey;
    coreStatusError = "";
    try {
      const statuses = await api.getCorePackageStatus();
      if (!disposed && seq === coreStatusSeq && key === scopeKey) coreStatuses = statuses;
    } catch (error) {
      if (!disposed && seq === coreStatusSeq && key === scopeKey) {
        coreStatusError = String(error);
        coreStatuses = null;
      }
    }
  }

  function chooseTab(tab: TabId, focus = false) {
    activeTab = tab;
    if (focus) void tick().then(() => document.getElementById(`settings-tab-${tabs.findIndex((item) => item.id === tab)}`)?.focus({ preventScroll: true }));
  }

  $effect(() => {
    if (activeTab !== "通用偏好") showPasswords = false;
    void focusSettingsTop();
  });

  async function focusSettingsTop() {
    await tick();
    if (settingsScroll) settingsScroll.scrollTop = 0;
  }

  $effect(() => {
    void scopeKey;
    untrack(() => {
      const seq = ++scopeSeq;
      settingsStatus = null;
      coreStatuses = null;
      storageInfo = null;
      pathNotice = "";
      assetUpdate = null;
      assetNotice = null;
      localAssetVersion = null;
      migrateOldFailure = null;
      syncProgress = null;
      void refreshSettingsStatus();
      if (!resourceOnly) void refreshCoreStatuses();
      void api.getStorageInfo().then((value) => {
        if (!disposed && seq === scopeSeq) storageInfo = value;
      }).catch(() => {});
      if (!resourceOnly) void api.getLocalAssetVersion().then((value) => {
        if (!disposed && seq === scopeSeq && !assetUpdate && !syncing) localAssetVersion = value;
      }).catch(() => {});
    });
  });

  onMount(() => {
    let unlistenProgress: (() => void) | undefined;
    void api.listPasswords().then((value) => { if (!disposed) passwords = value; }).catch((e) => { if (!disposed) toastError(String(e)); });
    void api.listGames().then((value) => { if (!disposed && Array.isArray(value)) games = value; }).catch(() => {});
    void api.readLog().then((value) => { if (!disposed) logText = value; }).catch(() => {});
    if (isTauri()) {
      void listen<AssetSyncProgressDto>("asset-sync-progress", ({ payload }) => {
        if (!disposed && syncing) syncProgress = payload;
      }).then((dispose) => {
        if (disposed) dispose();
        else unlistenProgress = dispose;
      }).catch(() => {});
    }
    return () => {
      disposed = true;
      unlistenProgress?.();
      clearSyncProgressTimer();
    };
  });

  let catNameDraft = $state("");
  let syncedCatName = $state<string | null>(null);

  $effect(() => {
    const external = config?.character_category_name;
    if (external == null) return;
    if (external !== syncedCatName) {
      syncedCatName = external;
      catNameDraft = external;
    }
  });

  async function saveCatName() {
    const v = catNameDraft.trim();
    if (!v || v === config?.character_category_name) return;
    try {
      await api.setCharacterCategoryName(v);
      toast("已更新分类名称");
      onchanged();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function toggleAutoEnable(next: boolean) {
    try {
      await api.setAutoEnable(next);
      onchanged();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function toggleMultipleModWarning(next: boolean) {
    try {
      await api.setWarnMultipleMods(next);
      onchanged();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function refreshLog() {
    try {
      logText = await api.readLog();
    } catch (e) {
      toastError(String(e));
    }
  }

  /// 日志时间戳是 UTC（tracing 默认 RFC3339），展示时转本地时间。
  function formatLog(text: string): string {
    return text.replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z/gm, (iso) => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return iso;
      const p = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    });
  }

  async function copyLog() {
    try {
      await navigator.clipboard.writeText(formatLog(logText));
      toast("日志已复制");
    } catch {
      toastError("复制失败");
    }
  }

  async function addModSource() {
    if (sourceBusy || runtimeLocked) return;
    if (!isTauri()) {
      toastError("浏览器预览不支持原生目录选择，请在桌面版操作");
      return;
    }
    const key = scopeKey;
    try {
      const path = await open({ directory: true, title: "选择外部 Mod 源目录" });
      if (typeof path !== "string" || !path.trim() || disposed || key !== scopeKey || runtimeLocked) return;
      sourceBusy = true;
      await api.addModSource(path);
      toast("外部 Mod 源已连接；源文件不会被复制或删除");
      void refreshSettingsStatus();
      onchanged();
    } catch (e) {
      toastError(String(e));
    } finally {
      sourceBusy = false;
    }
  }

  function normalizeSourcePath(path: string): string {
    return path
      .replace(/^\\\\\?\\/, "")
      .replace(/\\/g, "/")
      .replace(/\/+$/, "")
      .toLowerCase();
  }

  function isModUnderSource(mod: ModDto, source: string): boolean {
    if (mod.storage_kind !== "external") return false;
    const modPath = normalizeSourcePath(mod.path ?? "");
    const sourcePath = normalizeSourcePath(source);
    if (!modPath || !sourcePath) return false;
    return modPath === sourcePath || modPath.startsWith(`${sourcePath}/`);
  }

  function requestRemoveModSource(source: string) {
    if (sourceBusy || runtimeLocked) return;
    removeSourceTarget = source;
    removeSourceAffected = null;
    removeSourceCounting = true;
    removeSourceConfirmOpen = true;
    void api
      .listAllMods()
      .then((mods) => {
        if (removeSourceTarget !== source) return;
        removeSourceAffected = Array.isArray(mods)
          ? mods.filter((mod) => isModUnderSource(mod, source)).length
          : 0;
      })
      .catch(() => {
        if (removeSourceTarget === source) removeSourceAffected = null;
      })
      .finally(() => {
        if (removeSourceTarget === source) removeSourceCounting = false;
      });
  }

  async function confirmRemoveModSource() {
    const source = removeSourceTarget;
    removeSourceTarget = null;
    removeSourceCounting = false;
    if (!source || sourceBusy || runtimeLocked) return;
    sourceBusy = true;
    try {
      await api.removeModSource(source);
      toast("已解除外部 Mod 源连接，源文件未删除");
      void refreshSettingsStatus();
      onchanged();
    } catch (e) {
      toastError(String(e));
    } finally {
      sourceBusy = false;
    }
  }

  function formatBytes(bytes: number | null | undefined): string {
    if (bytes == null) return "未知";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function compactPath(path: string | null | undefined, root = config?.storage_root): string {
    if (!path) return "未配置";
    if (!root) return path;
    const normalizedPath = path.replace(/[\\/]+/g, "/").replace(/\/$/, "");
    const normalizedRoot = root.replace(/[\\/]+/g, "/").replace(/\/$/, "");
    if (normalizedPath.toLowerCase() === normalizedRoot.toLowerCase()) return "LiquiMod";
    if (normalizedPath.toLowerCase().startsWith(`${normalizedRoot.toLowerCase()}/`)) {
      return `LiquiMod/${normalizedPath.slice(normalizedRoot.length + 1)}`;
    }
    return path;
  }

  async function loadStorageInfo() {
    try {
      storageInfo = await api.getStorageInfo();
    } catch (e) {
      toastError(`读取存储信息失败：${e}`);
    }
  }

  async function pickStorageRoot() {
    if (runtimeLocked) return;
    if (!isTauri()) {
      toastError("浏览器预览不支持原生目录选择，请在桌面版操作");
      return;
    }
    const key = scopeKey;
    try {
      const path = await open({ directory: true, title: "选择 LiquiMod 数据存储盘符或文件夹" });
      if (typeof path !== "string" || !path.trim() || disposed || key !== scopeKey || runtimeLocked) return;
      migrateTarget = path;
      migrateConfirmOpen = true;
    } catch (e) {
      toastError(`存储迁移失败：${e}`);
    }
  }

  async function confirmMigrateStorage() {
    const path = migrateTarget;
    migrateTarget = null;
    if (!path || runtimeLocked) return;
    storageBusy = true;
    migrateWarning = null;
    try {
      const result = await api.migrateStorage(path);
      const warning = result.deployment_warning ?? null;
      migrateWarning = warning;
      if (warning) {
        toastError(`存储迁移已完成，但部署未完全迁移：${warning}`);
      } else {
        toast(`存储迁移完成：已复制 ${result.copied_files} 个文件（${formatBytes(result.copied_bytes)}）`);
      }
      await loadStorageInfo();
      await refreshSettingsStatus();
      onchanged();
    } catch (e) {
      toastError(`存储迁移失败：${e}`);
    } finally {
      storageBusy = false;
    }
  }

  function requestCleanupPreviousStorage() {
    if (runtimeLocked || !storageInfo?.previous_library_root) return;
    cleanupConfirmOpen = true;
  }

  async function confirmCleanupPreviousStorage() {
    if (runtimeLocked) return;
    storageBusy = true;
    try {
      const bytes = await api.cleanupPreviousLibrary();
      toast(
        bytes > 0
          ? `旧仓库已清理（${formatBytes(bytes)}）`
          : "旧仓库记录已清理（原目录已不存在）",
      );
      await loadStorageInfo();
      onchanged();
    } catch (e) {
      toastError(`清理旧仓库失败：${e}`);
    } finally {
      storageBusy = false;
    }
  }

  async function pickExe() {
    if (runtimeLocked) return;
    const key = scopeKey;
    if (!isTauri()) {
      toastError("浏览器预览不支持原生文件选择，请在桌面版操作");
      return;
    }
    try {
      const path = await open({
        directory: false,
        title: `选择《${activeGame.display_name}》主程序 · ${gameExeHint}`,
        filters: [{ name: "可执行文件", extensions: ["exe"] }],
      });
      if (typeof path === "string" && !disposed && key === scopeKey && !runtimeLocked) {
        await api.chooseGameExe(path, activeGameId);
        if (disposed || key !== scopeKey) return;
        pathNotice = "";
        toast("已更新路径");
        await refreshSettingsStatus();
        onchanged();
      }
    } catch (e) {
      toastError(String(e));
    }
  }

  async function handleRescan() {
    if (busy) return;
    busy = true;
    try {
      const res = await api.rescanLibrary();
      toast(`全库扫描完成：新增 ${res.added} 个，移除 ${res.removed} 个`);
      void refreshSettingsStatus();
      onchanged();
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function handleCleanCache() {
    if (busy) return;
    busy = true;
    try {
      const count = await api.cleanCache();
      toast(`已清理 ${count} 个无用封面缓存`);
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function openWebView2Download() {
    try {
      await api.openWebView2Download();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function copyDefenderCommand() {
    if (!diagStatus?.defender_command) return;
    try {
      await navigator.clipboard.writeText(diagStatus.defender_command);
      toast("Defender 排除命令已复制");
    } catch {
      toastError("复制失败，请手动选择命令");
    }
  }

  async function handleCheckAssetUpdate() {
    if (checkingUpdate || syncing || switchingGame || storageBusy) return;
    const key = scopeKey;
    checkingUpdate = true;
    assetUpdate = null;
    assetNotice = null;
    try {
      const res = await api.checkGameAssetsUpdate(assetKeys[activeGameId]);
      if (!disposed && key === scopeKey) {
        assetUpdate = res;
        localAssetVersion = res.local_version;
      }
    } catch (e) {
      if (!disposed && key === scopeKey) assetNotice = { text: `检查数据更新失败：${e}`, error: true };
    } finally {
      checkingUpdate = false;
    }
  }

  function clearSyncProgressTimer() {
    if (syncProgressTimer !== undefined) {
      clearTimeout(syncProgressTimer);
      syncProgressTimer = undefined;
    }
  }

  async function handleSyncAssets() {
    if (syncing || checkingUpdate || switchingGame || storageBusy || !assetUpdate) return;
    const key = scopeKey;
    assetNotice = null;
    clearSyncProgressTimer();
    syncing = true;
    syncProgress = {
      stage: "checking",
      percent: 5,
      current_file: null,
      downloaded_count: 0,
      total_count: 0,
      message: "正在连接云端并测速最优镜像...",
    };
    try {
      const res = await api.syncGameAssets(assetKeys[activeGameId]);
      if (!disposed && key === scopeKey) {
        localAssetVersion = res.version;
        assetUpdate = { has_update: false, local_version: res.version, remote_version: res.version };
        assetNotice = { text: `${assetGameLabel}图鉴已同步至 ${res.version}。`, error: false };
        onchanged();
      }
    } catch (e) {
      if (!disposed && key === scopeKey) assetNotice = { text: `数据同步失败：${e}`, error: true };
    } finally {
      syncing = false;
      clearSyncProgressTimer();
      if (!disposed && key === scopeKey) {
        syncProgressTimer = setTimeout(() => {
          syncProgressTimer = undefined;
          syncProgress = null;
        }, 4000);
      }
    }
  }

  let delayDraft = $state(0);
  let tokenDraft = $state("");
  let mirrorDraft = $state("");

  $effect(() => {
    if (config) {
      delayDraft = config.injection_delay_ms ?? 0;
      tokenDraft = config.github_token ?? "";
      mirrorDraft = config.github_mirror ?? "";
    }
  });

  async function autoDetectGame() {
    if (detectingGame || runtimeLocked) return;
    const key = scopeKey;
    pathNotice = "";
    detectingGame = true;
    try {
      const found = await api.autoDetectGameExe();
      if (disposed || key !== scopeKey || runtimeLocked) return;
      if (found) {
        await api.chooseGameExe(found, activeGameId);
        if (disposed || key !== scopeKey) return;
        toast("已找到并保存游戏主程序");
        await refreshSettingsStatus();
        onchanged();
      } else {
        pathNotice = `未找到 ${gameExeHint}，请选择游戏主程序。`;
      }
    } catch (e) {
      pathNotice = `自动查找失败：${e}`;
    } finally {
      detectingGame = false;
    }
  }

  async function handleInitMigoto() {
    if (runtimeLocked) {
      toastError("当前无法初始化运行入口，请结束正在运行的任务后再试。");
      return;
    }
    try {
      await api.switchToManagedMigoto();
      toast("✨ 已初始化 LiquiMod 本地 3DMigoto 运行入口！");
      await refreshSettingsStatus();
      onchanged();
    } catch (e) {
      toastError(`切换失败：${e}`);
    }
  }

  function requestSwitchGame(game: GameInfoDto) {
    if (game.id === activeGameId || scopeBusy) return;
    if (gameRunning) {
      toastError("游戏运行中，退出后可切换游戏");
      return;
    }
    switchConfirmGame = game;
    switchConfirmOpen = true;
  }

  async function confirmSwitchGame() {
    const target = switchConfirmGame;
    switchConfirmGame = null;
    if (!target || scopeBusy) return;
    if (gameRunning) {
      toastError("游戏运行中，退出后可切换游戏");
      return;
    }
    switchingGame = true;
    try {
      await api.switchGame(target.id);
      toast(`已切换到《${target.display_name}》`);
      ongamechanged?.();
      await onchanged();
    } catch (e) {
      toastError(`切换游戏失败：${e}`);
    } finally {
      switchingGame = false;
    }
  }

  async function handleMigrateOldMigoto() {
    if (runtimeLocked) {
      toastError("当前无法导入旧工作区，请结束正在运行的任务后再试。");
      return;
    }
    if (!isTauri()) {
      toastError("浏览器预览不支持原生目录选择，请在桌面版操作");
      return;
    }
    try {
      const oldDir = await open({
        directory: true,
        title: "选择包含 Mods 的旧 3DMigoto / SSMI 工作区目录",
      });
      if (typeof oldDir === "string") {
        migrateOldFailure = null;
        const res = await api.migrateModsFromOldMigoto(oldDir);
        if (res.failed_count > 0) {
          const errors = Array.isArray(res.errors) ? res.errors : [];
          migrateOldFailure = { failed: res.failed_count, errors };
          const preview = errors.slice(0, 3).join("；");
          toastError(
            `迁移完成：成功 ${res.migrated_count}/${res.total_found} 个，失败 ${res.failed_count} 个${preview ? `（${preview}${errors.length > 3 ? ` 等 ${errors.length} 条` : ""}）` : ""}`,
          );
        } else {
          toast(`✨ 迁移完成！扫描发现 ${res.total_found} 个 Mod，成功迁移导入 ${res.migrated_count} 个`);
        }
        onchanged();
      }
    } catch (e) {
      toastError(`迁移失败：${e}`);
    }
  }

  async function saveDelay() {
    try {
      await api.setInjectionDelay(delayDraft);
      toast("已保存注入延迟设置");
      onchanged();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function saveGithubSettings() {
    try {
      await api.setGithubToken(tokenDraft);
      await api.setGithubMirror(mirrorDraft);
      toast("已保存云端与镜像加速设置");
      onchanged();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function addPassword() {
    const v = newPassword.trim();
    if (!v || busy) return;
    busy = true;
    try {
      await api.addPassword(v);
      newPassword = "";
      passwords = await api.listPasswords();
      toast("已添加解压密码");
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function removePassword(v: string) {
    if (busy) return;
    busy = true;
    try {
      await api.removePassword(v);
      passwords = await api.listPasswords();
      toast("已移除解压密码");
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
    }
  }
</script>

<PageHeading title="设置" back={onback}>
  {#snippet meta()}
    {#if activeTab === "游戏配置" || activeTab === "运行组件" || activeTab === "诊断与维护"}
      <span>{activeGame.display_name}</span>
    {:else if activeTab === "Mod 与存储"}
      <span>数据仓库 · {activeGame.display_name}</span>
    {:else}
      <span>应用设置</span>
    {/if}
  {/snippet}
</PageHeading>

<div class="lm-settings">
  <div class="lm-subnav settings-nav" role="tablist" aria-label="设置分类" aria-orientation="vertical">
    {#each tabGroups as group (group.label)}
      <div class="settings-nav-group" role="presentation">
        <p>{group.label}</p>
        {#each group.items as tab (tab.id)}
          {@const TabIcon = tab.icon}
          {@const index = tabs.indexOf(tab)}
          <button
            type="button"
            id={'settings-tab-' + index}
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls="settings-pane"
            tabindex={activeTab === tab.id ? 0 : -1}
            class="lm-navitem"
            class:lm-active={activeTab === tab.id}
            onclick={() => chooseTab(tab.id)}
            onkeydown={(e) => {
              const offsets: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 };
              const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1
                : e.key in offsets ? (index + offsets[e.key] + tabs.length) % tabs.length : null;
              if (next !== null) { e.preventDefault(); chooseTab(tabs[next].id, true); }
            }}
          >
            <i class="settings-icon" style:--icon-color={tab.tint} aria-hidden="true">
              <TabIcon size={16} duotone={false} />
            </i>
            <span>{tab.id}</span>
          </button>
        {/each}
      </div>
    {/each}
  </div>

  <div class="lm-scroll" id="settings-pane" role="tabpanel" tabindex="0"
    aria-labelledby={'settings-tab-' + tabs.findIndex((tab) => tab.id === activeTab)}
    bind:this={settingsScroll} onscroll={() => {
    if (gameMenuOpen && settingsScroll?.scrollTop !== gameMenuScrollTop) closeGameMenu();
  }}>
    <div class="lm-sheet settings-sheet">
      <h2 class="settings-page-head">{activeTab}</h2>

      {#key scopeKey}
        {#if supportsRuntime(activeGameId)}
          <div hidden={activeTab !== "运行组件"}>
            <CorePackages game={activeGameId} core={coreName} statuses={coreStatuses} statusError={coreStatusError}
              {gameRunning} bind:busy={coreBusy} onrefresh={refreshCoreStatuses}
              oninstalled={() => { void onchanged(); void refreshSettingsStatus(); }} />
          </div>
        {/if}
      {/key}

      {#if activeTab === "游戏配置"}
        {#if resourceOnly}
          <section class="settings-hero" aria-labelledby="resource-title">
            <span class="settings-state"><IconFolder size={16} />仅管理资源</span>
            <h3 id="resource-title">{activeGame.display_name} · 独立仓库</h3>
            <p>可识别和导入 Mod，管理标签、外观与预设清单。该游戏暂未开放启动、部署和热重载。</p>
            <div class="settings-hero-actions">
              <button type="button" class="lm-outline" onclick={() => chooseTab("Mod 与存储", true)}>查看仓库</button>
            </div>
          </section>
        {:else}
        <section class="settings-hero" aria-labelledby="setup-state">
          <span class="settings-state" class:lm-warning={overviewState !== "ready" && overviewState !== "running" && overviewState !== "loading"}>
            {#if overviewState === "ready"}<IconCheckCircle size={16} />准备就绪
            {:else if overviewState === "running"}<IconInfo size={16} />游戏运行中
            {:else if overviewState === "loading"}<IconInfo size={16} />正在检查
            {:else}<IconAlertTriangle size={16} />需要关注{/if}
          </span>
          <h3 id="setup-state">{overviewText.title}</h3>
          <p>{overviewText.detail}</p>
          {#if pathNotice && overviewState === "path"}<p class="lm-warning" role="status">{pathNotice}</p>{/if}
          <div class="settings-hero-actions">
            {#if overviewState === "path"}
              {#if pathNotice}
                <button class="lm-primary" type="button" disabled={runtimeLocked || detectingGame} onclick={pickExe}>手动选择</button>
                <button class="lm-outline" type="button" disabled={runtimeLocked || detectingGame} onclick={autoDetectGame}>重新查找</button>
              {:else}
                <button class="lm-primary" type="button" disabled={runtimeLocked || detectingGame} onclick={autoDetectGame}>{detectingGame ? "查找中…" : "自动查找游戏"}</button>
                <button class="lm-outline" type="button" disabled={runtimeLocked || detectingGame} onclick={pickExe}>手动选择</button>
              {/if}
            {:else if overviewState === "components" || overviewState === "component-error"}
              <button class="lm-primary" type="button" onclick={() => chooseTab("运行组件", true)}>打开运行组件</button>
            {:else if overviewState === "entry"}
              <button class="lm-primary" type="button" onclick={() => chooseTab("诊断与维护", true)}>查看运行入口</button>
            {:else if overviewState === "volume"}
              <button class="lm-primary" type="button" onclick={() => chooseTab("Mod 与存储", true)}>查看数据仓库</button>
            {:else if overviewState === "deployment" && ondiagnose}
              <button class="lm-primary" type="button" onclick={() => ondiagnose?.("deployment")}>查看部署问题</button>
            {:else if overviewState === "error"}
              <button class="lm-outline" type="button" onclick={refreshSettingsStatus}>重新检查</button>
            {:else if overviewState !== "loading"}
              <button class="lm-outline" type="button" onclick={() => chooseTab("诊断与维护", true)}>查看运行状态</button>
            {/if}
          </div>
        </section>
        {/if}
        <section class="settings-group">
          <h3>{resourceOnly ? "游戏档案" : "启动配置"}</h3>
          <div class="lm-setting">
            <div>
              <b>当前游戏</b>
              <p>每个游戏使用独立的 Mod 仓库与配置。</p>
              {#if gameRunning}<p id="game-switch-lock" class="lm-setting-notice">游戏运行中，退出后可切换游戏。</p>{/if}
            </div>
            <div>
              <button
                bind:this={gameMenuAnchor}
                type="button"
                class="lm-game-trigger"
                aria-label={`切换游戏，当前为${activeGame.display_name} · ${switchingGame ? "切换中…" : modeLabel}`}
                aria-haspopup="menu"
                aria-expanded={gameMenuOpen}
                aria-busy={switchingGame}
                aria-describedby={gameRunning ? "game-switch-lock" : undefined}
                disabled={gameSwitchLocked}
                onclick={() => (gameMenuOpen ? closeGameMenu() : openGameMenu())}
                onkeydown={(event) => {
                  if (!gameMenuOpen && event.key === "ArrowDown") {
                    event.preventDefault();
                    openGameMenu();
                  }
                }}
              >
                <span class="lm-game-symbol"><IconGamepad size={16} /></span>
                <span class="lm-game-name">
                  <span>{activeGame.display_name}</span>
                  <small>{switchingGame ? "切换中…" : modeLabel}</small>
                </span>
                <IconChevronDown size={14} class="lm-game-caret" />
              </button>
            </div>
          </div>

          {#if !resourceOnly}
            <div class="lm-setting">
              <div>
                <b>游戏主程序</b>
                {#if activeGameId === "wuwa"}
                  <p>选择 Wuthering Waves.exe。模组启动使用 DirectX 11，原版启动保留游戏设置。</p>
                {:else if activeGameId === "zzz" && !config?.game_exe}
                  <p>选择与 ZenlessZoneZero_Data 同目录的 ZenlessZoneZero.exe。</p>
                {/if}
                <p class="lm-path" title={config?.game_exe ?? "未配置"}>{config?.game_exe ?? "未配置"}</p>
              </div>
              {#if config?.game_exe && overviewState !== "path"}
                <div class="lm-row-actions">
                  <button type="button" class="lm-outline" onclick={pickExe} disabled={runtimeLocked}>更改路径</button>
                  <button type="button" class="lm-outline lm-icon" aria-label="打开游戏目录" title="打开游戏目录"
                    onclick={() => config?.game_exe && api.openPathInExplorer(config.game_exe)}><IconFolderOpen size={15} /></button>
                </div>
              {/if}
            </div>

            {#if onworkmode}
              <div class="lm-setting">
                <div>
                  <b>工作模式</b>
                  <p>游玩模式直接进入游戏；抓取模式便于抓取模型与贴图。</p>
                </div>
                <div>
                  <button
                    type="button"
                    class="lm-outline"
                    aria-haspopup="menu"
                    aria-expanded={modeMenuOpen}
                    disabled={gameRunning}
                    title={gameRunning ? "工作模式 · 游戏运行中，退出后可操作" : "工作模式"}
                    onclick={(e) => openModeMenu(e.currentTarget as HTMLElement)}
                  >
                    {config?.work_mode === "dev" ? "抓取模式" : "游玩模式"}
                    <IconChevronDown size={14} />
                  </button>
                </div>
              </div>
            {/if}


          {/if}
        </section>
        {#if !resourceOnly}
          <section class="settings-group"><h3>运行准备</h3>
            <div class="lm-setting">
              <div><b>运行组件</b><p>{coreName} 游戏核心 · XXMI 注入器</p></div>
              <div><button type="button" class="lm-outline" onclick={() => chooseTab("运行组件", true)}>查看组件 <IconChevronRight size={14} /></button></div>
            </div>
          </section>
          <details class="settings-advanced">
            <summary class="lm-disclosure">高级启动选项</summary>
            <div class="lm-setting">
              <div>
                <b>初始化延迟</b>
                <p>按官方 XXMI 方式写入 d3dx.ini 的 [System]，仅在启动时机过早时调整（默认 0 ms）。</p>
              </div>
              <div class="lm-delay">
                <input
                  aria-label="初始化延迟"
                  type="range"
                  min="0"
                  max="3000"
                  step="100"
                  style:--fill={delayDraft / 30 + "%"}
                  bind:value={delayDraft}
                  onchange={saveDelay}
                />
                <span class="lm-ms">{delayDraft} ms</span>
              </div>
            </div>


          </details>
        {/if}
      {:else if activeTab === "诊断与维护"}
        {#if !resourceOnly}
          {#if gameRunning}<p class="settings-notice">游戏运行中。退出游戏后可重新关联运行入口或修复部署。</p>{/if}
          <section class="settings-group">
            <h3>运行准备</h3>
            <div class="lm-setting">
              <div><b>诊断中心</b><p>查看环境检查、Mod 部署与冲突，按问题处理。</p></div>
              {#if ondiagnose}<div><button type="button" class="lm-primary" onclick={() => ondiagnose?.()}>前往诊断</button></div>{/if}
            </div>
            <div class="lm-setting">
              <div>
                <b>3Dmigoto Mods 目录</b>
                <p class="lm-path" title={config?.mods_dir ?? "未初始化"}>
                  {compactPath(config?.mods_dir, config?.storage_root)}
                </p>
                <p>当前游戏的 Junction 入口。</p>
              </div>
              <div class="lm-row-actions">
                {#if config?.mods_dir}
                  <button
                    type="button"
                    class="lm-outline lm-icon"
                    title="在资源管理器中打开"
                    aria-label="打开 Mods 目录"
                    onclick={() => config?.mods_dir && api.openPathInExplorer(config.mods_dir)}
                  >
                    <IconFolderOpen size={15} />
                  </button>
                {/if}
                <small class={config?.mods_dir ? "lm-enabled" : "lm-warning"}>
                  {config?.mods_dir ? "LiquiMod 托管" : "尚未初始化"}
                </small>
                <button
                  type="button"
                  class="lm-outline"
                  disabled={runtimeLocked}
                  title={gameRunning ? "游戏运行中，退出后可初始化或修复入口" : undefined}
                  onclick={() => (initConfirmOpen = true)}
                >
                  {config?.mods_dir ? "重新关联入口" : "初始化运行入口"}
                </button>
              </div>
            </div>


            {#if diagStatus?.checks.some((check) => check.id === "webview2" && check.state === "fail")}
              <div class="lm-setting"><div><b>WebView2 运行时</b><p>需要修复桌面运行环境。</p></div>
                <div><button class="lm-outline" type="button" onclick={openWebView2Download}>打开 WebView2 下载页</button></div>
              </div>
            {/if}
          </section>
        {/if}
        <section class="settings-group"><h3>维护工具</h3>
          {#if !resourceOnly && diagStatus?.defender_command}
          <div class="lm-setting">
                <div>
                  <b>Defender 排除项命令</b>
                  <p class="lm-code select-all">{diagStatus.defender_command}</p>
                </div>
                <div>
                  <button type="button" class="lm-outline" onclick={copyDefenderCommand}>复制命令</button>
                </div>
              </div>
          {/if}

          <div class="lm-setting">
            <div>
              <b>全库扫描与对齐</b>
              <p>重新扫描 Library 与外部源，更新索引与统计数据。</p>
            </div>
            <div>
              <button type="button" class="lm-outline" disabled={busy} onclick={handleRescan}>
                全库扫描与对齐
              </button>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>封面缓存</b>
              <p>清理不再使用的封面缓存文件，不修改 Mod 本身。</p>
            </div>
            <div>
              <button type="button" class="lm-outline" disabled={busy} onclick={handleCleanCache}>
                清理封面缓存
              </button>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>运行日志</b>
              <p>读取当前日志文件预览；不会自动上传。</p>
            </div>
            <div class="lm-row-actions">
              <button type="button" class="lm-outline" onclick={refreshLog}>刷新</button>
              <button type="button" class="lm-outline" onclick={copyLog}>复制</button>
            </div>
          </div>
          <pre class="lm-log">{formatLog(logText) || "（暂无日志）"}</pre>

        </section>
      {:else if activeTab === "Mod 与存储"}
        {#if gameRunning}<p class="settings-notice">游戏运行中。退出游戏后可迁移仓库、清理备份或更改外部来源。</p>{/if}
        {#if settingsStatus?.deployment.configured && !settingsStatus.junction_supported}
          <p class="settings-notice lm-warning">当前仓库与 Mods 目录须迁移到同一 NTFS 或 ReFS 卷后才能部署。</p>
        {/if}
        <section class="settings-group"><h3>数据仓库</h3>
          <div class="lm-setting">
            <div>
              <b>数据仓库</b>
              <p class="lm-path" title={storageInfo?.storage_root ?? config?.storage_root ?? "读取中…"}>
                {storageInfo?.storage_root ?? config?.storage_root ?? "读取中…"}
              </p>
              <p>
                仓库占用 {formatBytes(storageInfo?.bytes)} · {storageInfo?.files ?? "—"} 文件 · 所在盘可用 {formatBytes(storageInfo?.available_bytes)}
              </p>
            </div>
            <div class="lm-row-actions">
              <button type="button" class="lm-outline" disabled={runtimeLocked} onclick={pickStorageRoot}>
                {storageBusy ? "处理中…" : "迁移到…"}
              </button>
              <button
                type="button"
                class="lm-outline lm-icon"
                title="打开数据存储目录"
                aria-label="打开数据存储目录"
                disabled={!storageInfo?.storage_root || storageBusy}
                onclick={() => storageInfo?.storage_root && api.openPathInExplorer(storageInfo.storage_root)}
              >
                <IconFolderOpen size={15} />
              </button>
            </div>
          </div>

          {#if migrateWarning}
            <div class="lm-setting">
              <div>
                <b class="lm-warning">迁移后部署提醒</b>
                <p>{migrateWarning}</p>
                <p>请打开诊断与维护，核对运行入口与部署状态。</p>
              </div>
              <div>
                <small class="lm-warning">需处理</small>
              </div>
            </div>
          {/if}

          {#if storageInfo?.previous_library_root}
            <div class="lm-setting">
              <div>
                <b class="lm-warning">迁移备份仍保留（不参与运行）</b>
                <p>当前使用新的 LiquiMod/Library；确认内容无误后可清理旧仓库。</p>
                <p class="lm-path" title={storageInfo.previous_library_root}>{storageInfo.previous_library_root}</p>
              </div>
              <div>
                <button type="button" class="lm-outline lm-danger" disabled={runtimeLocked} onclick={requestCleanupPreviousStorage}>
                  清理旧仓库
                </button>
              </div>
            </div>
          {/if}

          <div class="lm-setting">
            <div>
              <b>当前游戏的 Mod 库</b>
              <p class="lm-path" title={config?.library_root ?? "…"}>
                {compactPath(config?.library_root, config?.storage_root)}
              </p>
            </div>
            <div>
              <button
                type="button"
                class="lm-outline"
                onclick={() => config?.library_root && api.openPathInExplorer(config.library_root)}
              >打开仓库</button>
            </div>
          </div>


        </section>
        <section class="settings-group"><h3>外部来源</h3>
          <div class="lm-setting">
            <div>
              <b>外部 Mod 源</b>
              <p>仅建立索引并保留源文件，解除连接不会删除源文件。</p>
            </div>
            <div>
              <button type="button" class="lm-primary" disabled={sourceBusy || runtimeLocked} onclick={addModSource}>
                {sourceBusy ? "处理中…" : "添加目录"}
              </button>
            </div>
          </div>

          {#if config?.mod_sources?.length}
            {#each config.mod_sources as source (source)}
              <div class="lm-setting">
                <div>
                  <b class="lm-path" title={source}>{source}</b>
                  <p class:lm-warning={settingsStatus?.unavailable_sources.includes(source)}>
                    {settingsStatus?.unavailable_sources.includes(source) ? "来源离线 · 请恢复原目录后重新检查。" : settingsStatus ? "已连接" : "已保存来源路径"}
                  </p>
                </div>
                <div>
                  <button
                    type="button"
                    class="lm-outline lm-danger"
                    aria-label={`解除外部 Mod 源 ${source}`}
                    disabled={sourceBusy || runtimeLocked}
                    onclick={() => requestRemoveModSource(source)}
                  >解除</button>
                </div>
              </div>
            {/each}
          {:else}
            <p class="lm-note">尚未添加外部源。应用内安装的 Mod 默认保存在当前数据根下的 Library。</p>
          {/if}


        </section>
        <section class="settings-group"><h3>{activeGame.display_name} · Mod 行为</h3>
          {#if !resourceOnly}
            <div class="lm-setting">
              <div>
                <b>安装后自动启用</b>
                <p>解压并导入 Mod 成功后，立即创建 Junction 部署到游戏。</p>
              </div>
              <div>
                <button
                  type="button"
                  class="lm-sw"
                  role="switch"
                  aria-checked={config?.auto_enable ?? false}
                  aria-label="自动启用"
                  onclick={() => toggleAutoEnable(!(config?.auto_enable ?? false))}
                ></button>
              </div>
            </div>


          {/if}
          <div class="lm-setting">
            <div>
              <b>角色库名称</b>
              <p>同时用于侧栏和页面标题的默认角色大类显示名。</p>
            </div>
            <div class="lm-alias">
              <input
                bind:value={catNameDraft}
                aria-label="角色分类名称"
                class="lm-field lm-alias-input"
                onkeydown={(e) => !e.isComposing && e.key === "Enter" && saveCatName()}
              />
              <button
                type="button"
                class="lm-primary"
                disabled={!catNameDraft.trim() || catNameDraft.trim() === config?.character_category_name}
                onclick={saveCatName}
              >保存</button>
            </div>
          </div>

        </section>
        {#if !resourceOnly}
          <section class="settings-group"><h3>旧版数据</h3>
            <div class="lm-setting">
              <div>
                <b>迁移旧版 Mod</b>
                <p>从旧 3DMigoto / SSMI 工作区目录扫描并迁移已发现的 Mod。</p>
                {#if migrateOldFailure}
                  <p class="lm-warning">
                    上次迁移有 {migrateOldFailure.failed} 个 Mod 未导入{#if migrateOldFailure.errors.length > 0}：{migrateOldFailure.errors.slice(0, 3).join("；")}{migrateOldFailure.errors.length > 3 ? ` 等 ${migrateOldFailure.errors.length} 条` : ""}{/if}
                  </p>
                {/if}
              </div>
              <div>
                <button
                  type="button"
                  class="lm-outline"
                  disabled={runtimeLocked}
                  title={gameRunning ? "游戏运行中，退出后可迁移旧版 Mod" : undefined}
                  onclick={handleMigrateOldMigoto}
                >迁移旧版 Mod</button>
              </div>
            </div>

          </section>
        {/if}
      {:else if activeTab === "通用偏好"}
        <section class="settings-group">
          <div class="theme-heading">
            <h3>界面主题</h3>
            <div class="lm-segment" role="group" aria-label="视觉风格" aria-busy={themePending}>
              {#each appearances as style}
                {@const active = resolveAppearance(config?.appearance) === style}
                <button
                  type="button"
                  aria-pressed={active}
                  aria-disabled={themePending || !onpickappearance}
                  onclick={() => !themePending && !active && onpickappearance?.(style)}
                >
                  {#if style === "glass"}
                    液态玻璃 <span class="experiment">实验性</span>
                  {:else}
                    经典
                  {/if}
                </button>
              {/each}
            </div>
          </div>
          <ThemePicker value={config?.theme ?? "auto"} busy={themePending} onpick={onpicktheme} />

          <div class="lm-setting">
            <div>
              <b>多 Mod 风险提示</b>
              <p>同一角色启用多个 Mod 时，在卡片和详情页显示提醒。</p>
            </div>
            <div>
              <button
                type="button"
                class="lm-sw"
                role="switch"
                aria-checked={config?.warn_multiple_mods ?? true}
                aria-label="多 Mod 风险提示"
                onclick={() => toggleMultipleModWarning(!(config?.warn_multiple_mods ?? true))}
              ></button>
            </div>
          </div>
          <ShortcutReference />
        </section>
        <section class="settings-group">
          <h3>桌面与小窗</h3>
          <DesktopOptions />
        </section>
        <section class="settings-group"><h3>压缩包</h3>
          <div class="lm-setting">
            <div>
              <b>解压密码本</b>
              <p>安装加密压缩包时将自动轮询密码本，无需每次重复输入。</p>
            </div>
            <div class="lm-pw-add">
              <input
                bind:value={newPassword}
                type="password"
                placeholder="添加解压密码…"
                aria-label="添加解压密码"
                class="lm-field"
                onkeydown={(e) => !e.isComposing && e.key === "Enter" && addPassword()}
              />
              <button
                type="button"
                class="lm-primary"
                disabled={!newPassword.trim() || busy}
                onclick={addPassword}
              >添加</button>
            </div>
          </div>

          {#if passwords.length > 0}
            <button type="button" class="lm-plain password-visibility" aria-pressed={showPasswords} onclick={() => (showPasswords = !showPasswords)}>
              {showPasswords ? "隐藏已保存密码" : "显示已保存密码"}
            </button>
            <div class="lm-pw-list">
              {#each passwords as p, index (p)}
                <span class="lm-pw-chip">
                  <span>{showPasswords ? p : `密码 ${index + 1}`}</span>
                  <button
                    type="button"
                    class="lm-pw-remove"
                    aria-label={`移除第 ${index + 1} 条密码`}
                    disabled={busy}
                    onclick={() => removePassword(p)}
                  >
                    <IconClose size={12} />
                  </button>
                </span>
              {/each}
            </div>
          {:else}
            <p class="lm-note">（暂无记录的解压密码）</p>
          {/if}

        </section>
      {:else if activeTab === "连接与数据"}
        {#if !resourceOnly}
          <section class="settings-group">
            <h3>游戏图鉴</h3>
            <div class="lm-setting">
              <div>
                <b>{assetSectionTitle}</b>
                <p>当前版本 {localAssetVersion || "内嵌预置版本"}
                  {#if assetUpdate?.has_update} · {assetUpdate.remote_version ? `可用版本 ${assetUpdate.remote_version}` : "有可用数据更新"}
                  {:else if assetUpdate} · 已是最新版本{/if}
                </p>
                {#if assetNotice}<p class:lm-warning={assetNotice.error} role="status">{assetNotice.text}</p>{/if}
              </div>
              <div class="lm-row-actions">
                <button type="button" class="lm-outline" disabled={checkingUpdate || syncing || switchingGame || storageBusy}
                  onclick={handleCheckAssetUpdate}>{checkingUpdate ? "检查中…" : "检查数据更新"}</button>
                {#if assetUpdate || syncing}
                  <button type="button" class:lm-primary={assetUpdate?.has_update} class:lm-outline={!assetUpdate?.has_update}
                    disabled={syncing || checkingUpdate || switchingGame || storageBusy}
                    onclick={handleSyncAssets}>{syncing ? "正在同步…" : assetUpdate?.has_update ? assetSyncLabel : "重新同步数据"}</button>
                {/if}
              </div>
            </div>
            {#if syncProgress}
              <p class="settings-notice" role="status">{syncProgress.message}</p>
              <progress aria-label="图鉴同步进度" max="100" value={syncProgress.percent}></progress>
            {/if}
          </section>
        {/if}
        <section class="settings-group"><h3>全局网络配置</h3>
          <div class="lm-setting network">
            <div>
              <b>GitHub 镜像与加速通道（可选）</b>
              <p>国内环境若无法直连 GitHub，可配置镜像前缀（如 https://ghproxy.net/）；Personal Access Token 仅用于避免限流。</p>
              <div class="lm-inline-fields">
                <input
                  bind:value={mirrorDraft}
                  placeholder="镜像加速前缀 (如 https://ghproxy.net)"
                  aria-label="GitHub 镜像加速前缀"
                  class="lm-field"
                />
                <input
                  bind:value={tokenDraft}
                  type="password"
                  placeholder="GitHub Personal Access Token (防限流)"
                  aria-label="GitHub Personal Access Token"
                  autocomplete="off"
                  class="lm-field"
                />
              </div>
            </div>
            <div>
              <button type="button" class="lm-outline" onclick={saveGithubSettings}>保存加速配置</button>
            </div>
          </div>

        </section>
      {:else if activeTab === "关于"}
        <AboutPanel />
      {/if}
    </div>
  </div>
</div>

<Dialog
  bind:open={removeSourceConfirmOpen}
  title="解除外部 Mod 源"
  confirmLabel="解除连接"
  danger
  onconfirm={confirmRemoveModSource}
>
  {#if removeSourceTarget}
    <p>将断开以下外部 Mod 源：</p>
    <p class="lm-code" style="margin-top: 8px">{removeSourceTarget}</p>
    {#if removeSourceCounting}
      <p style="margin-top: 10px">正在统计受影响的 Mod…</p>
    {:else if removeSourceAffected != null && removeSourceAffected > 0}
      <p style="margin-top: 10px">该源下有 {removeSourceAffected} 个外部 Mod 将受影响。</p>
    {:else if removeSourceAffected === 0}
      <p style="margin-top: 10px">当前索引中没有该源下的外部 Mod。</p>
    {:else}
      <p style="margin-top: 10px">无法统计受影响的 Mod 数量。</p>
    {/if}
    <p style="margin-top: 10px">
      确认解除后，源文件不会删除，但该源下外部 Mod 的索引、分类与备注将被移除。
    </p>
    <p style="margin-top: 10px">之后可重新添加该目录。</p>
  {/if}
</Dialog>

<Dialog bind:open={initConfirmOpen} title={config?.mods_dir ? "重新关联运行入口" : "初始化运行入口"} confirmLabel="确认关联" onconfirm={handleInitMigoto}>
  <p>将创建并关联当前游戏的 LiquiMod 托管 Mods 目录。</p>
</Dialog>

<Dialog bind:open={migrateConfirmOpen} title="迁移数据仓库" confirmLabel="开始迁移" onconfirm={confirmMigrateStorage}>
  {#if migrateTarget}
    <p>将把 LiquiMod 核心仓库复制到：</p>
    <p class="lm-code" style="margin-top: 8px">{migrateTarget}</p>
    <p style="margin-top: 10px">旧仓库会暂时保留，确认迁移完成后可在此页面手动清理。</p>
  {/if}
</Dialog>

<Dialog
  bind:open={cleanupConfirmOpen}
  title="清理旧仓库"
  confirmLabel="删除旧仓库"
  danger
  onconfirm={confirmCleanupPreviousStorage}
>
  {#if storageInfo?.previous_library_root}
    <p>确定删除旧仓库吗？</p>
    <p class="lm-code" style="margin-top: 8px">{storageInfo.previous_library_root}</p>
    <p style="margin-top: 10px">此操作只会清理已经完成迁移的旧 LiquiMod 仓库，不会影响当前仓库。</p>
  {/if}
</Dialog>

<Dialog
  bind:open={switchConfirmOpen}
  title={`切换到《${switchConfirmGame?.display_name ?? ""}》`}
  confirmLabel="切换游戏"
  onconfirm={confirmSwitchGame}
>
  {#if switchConfirmGame}
    <p>
      {#if supportsRuntime(switchConfirmGame.id)}
        切换后将使用《{switchConfirmGame.display_name}》独立的 Mod 仓库、3Dmigoto 工作区与 {switchConfirmGame.core_package} 核心套件。
      {:else}
        切换后将使用《{switchConfirmGame.display_name}》独立的资源仓库，可导入和整理 Mod，暂不支持启动和部署。
      {/if}
    </p>
    <p style="margin-top: 10px">
      请先退出正在运行的游戏；当前游戏的仓库与配置会保留，可随时切回。
    </p>
  {/if}
</Dialog>

{#if gameMenuOpen && activeTab === "游戏配置" && !gameSwitchLocked}
  <MenuPopover
    anchor={gameMenuAnchor}
    options={gameMenuOptions}
    label="选择游戏"
    onclose={closeGameMenu}
  />
{/if}

{#if modeMenuOpen}
  <MenuPopover
    anchor={modeAnchor}
    options={modeOptions}
    label="工作模式"
    onclose={() => {
      modeMenuOpen = false;
      modeAnchor?.focus({ preventScroll: true });
    }}
  />
{/if}

<style>
  .settings-nav-group { margin-bottom: 16px; }
  .settings-nav-group > p { font-size: 12px; font-weight: 600; color: var(--lm-sub); margin: 0 0 6px 8px; line-height: 28px; }
  .settings-nav .lm-navitem { height: 38px; margin-bottom: 2px; gap: 10px; padding-inline: 8px; }
  .settings-nav .lm-active { background: var(--lm-selected); box-shadow: none; }
  .settings-icon {
    width: 22px;
    height: 22px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 6px;
    background: linear-gradient(color-mix(in srgb, var(--icon-color), white 14%), var(--icon-color));
    box-shadow: inset 0 0 0 1px #0000000a, 0 1px 2px #0001;
  }
  .settings-icon :global(svg) { color: white; width: 15px; height: 15px; stroke-width: 1.9; }
  #settings-pane { padding-inline: var(--lm-edge) calc(var(--settings-edge) - var(--lm-scrollbar)); }
  .settings-sheet {
    padding-bottom: 48px;
    container-type: inline-size;
  }
  .settings-page-head { margin-bottom: 14px; font-size: 21px; line-height: 28px; }
  .settings-hero {
    padding: 20px 32% 20px 20px;
    background: var(--lm-surface, var(--lm-panel)) url("../assets/brand/controller.svg") right 4% center / min(24%, 160px) auto no-repeat;
    box-shadow: var(--lm-card-shadow);
    border-radius: var(--lm-card-radius);
    overflow-wrap: anywhere;
  }
  .settings-hero h3 { font-size: 18px; line-height: 24px; margin-block: 4px; }
  .settings-state { display: flex; align-items: center; gap: 8px; color: var(--lm-accent); font-size: 12px; }
  .settings-hero-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
  .settings-hero-actions:empty { display: none; }
  .settings-group { margin-top: 16px; }
  .settings-group > h3, .theme-heading h3 { font-size: 16px; line-height: 24px; }
  .settings-group > h3 { padding-top: 16px; }
  .theme-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 12px;
  }
  .theme-heading .lm-segment { height: 36px; }
  .theme-heading button { gap: 6px; padding-inline: 14px; }
  .experiment {
    color: var(--lm-accent);
    background: color-mix(in srgb, var(--lm-accent) 10%, var(--lm-panel));
    font-size: 11px;
    font-weight: 600;
    border-radius: var(--lm-pill);
    padding: 1px 6px;
    line-height: 16px;
  }
  .settings-group > :last-child { border-bottom: 0; }
  .settings-group > .lm-setting > div:only-child { display: block; max-width: 100%; }
  @container (max-width: 580px) {
    .settings-hero { padding: 16px 32% 16px 16px; }
    .settings-group > .lm-setting { gap: 12px; }
    .lm-setting .lm-game-trigger { width: 188px; }
  }
  @container (max-width: 460px) {
    .settings-hero { padding: 16px; background: var(--lm-surface, var(--lm-panel)); }
    .settings-group > .lm-setting { align-items: flex-start; flex-direction: column; }
    .settings-group > .lm-setting > div:last-child { max-width: 100%; }
  }
  .settings-notice { margin: 8px 0; color: var(--lm-sub); overflow-wrap: anywhere; }
  .settings-advanced { margin-top: 12px; font-size: 13px; }
  .settings-advanced summary { min-height: 50px; font-weight: 500; }
  .settings-advanced[open] summary { border-bottom: 1px solid var(--lm-line); }
  .settings-advanced .lm-setting { border: 0; }
  .password-visibility { margin: 8px 0; }
  .lm-row-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .lm-game-trigger {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    width: 216px;
    max-width: 100%;
    min-height: 48px;
    padding: 4px 12px;
    text-align: left;
    border: 1px solid var(--lm-border);
    border-radius: var(--lm-r);
    background: var(--lm-tint);
  }
  .lm-game-trigger:hover:enabled,
  .lm-game-trigger[aria-expanded="true"] {
    border-color: color-mix(in srgb, var(--lm-accent) 45%, var(--lm-border));
    background: var(--lm-hover);
  }
  .lm-game-symbol {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    background: var(--lm-selected);
    color: var(--lm-accent);
  }
  .lm-game-name {
    display: grid;
    gap: 1px;
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
    color: var(--lm-ink);
    overflow-wrap: anywhere;
  }
  .lm-game-name small {
    font-size: 11px;
    font-weight: 400;
  }
  .lm-game-trigger :global(.lm-game-caret) { color: var(--lm-sub); }
  .lm-game-trigger[aria-expanded="true"] :global(.lm-game-caret) { transform: rotate(180deg); }
  .lm-setting .lm-setting-notice { color: var(--lm-sub); }
  .lm-alias {
    width: 176px;
  }
  .lm-alias-input {
    flex: 1;
    min-width: 0;
    padding: 0 10px;
    background: var(--lm-canvas);
  }
  .lm-alias .lm-primary {
    flex: none;
  }
  .lm-path {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace;
    font-size: 12px;
    color: var(--lm-text);
  }
  .lm-code {
    font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace;
    font-size: 11px;
    overflow-wrap: anywhere;
    user-select: text;
    color: var(--lm-text);
  }
  :global(.lm-spin) {
    animation: lm-settings-spin 0.9s linear infinite;
  }
  @keyframes lm-settings-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .lm-delay {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .lm-delay input[type="range"] {
    width: clamp(90px, 12vw, 170px);
    accent-color: var(--lm-accent);
  }
  @media (forced-colors: none) {
    .lm-delay input[type="range"] {
      appearance: none;
      height: 26px;
      border-radius: var(--lm-pill);
      cursor: pointer;
    }
    .lm-delay input::-webkit-slider-runnable-track {
      height: 5px;
      border-radius: var(--lm-pill);
      background: linear-gradient(to right, var(--lm-accent) var(--fill), var(--lm-border) var(--fill));
    }
    .lm-delay input::-webkit-slider-thumb {
      appearance: none;
      width: 19px;
      height: 19px;
      margin-top: -7px;
      background: white;
      border-radius: 50%;
      box-shadow: 0 0 0 1px #0001, 0 1px 5px #0003;
    }
    .lm-delay input:focus-visible { outline-offset: 3px; }
  }
  .lm-inline-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin-top: 12px;
  }
  .network { flex-direction: column; align-items: stretch; gap: 12px; }
  .network > div:last-child { align-self: flex-end; }
  @container (max-width: 630px) {
    .lm-inline-fields { grid-template-columns: 1fr; }
    .settings-group .lm-setting.network { align-items: stretch; }
  }
  .lm-log {
    margin: 0 0 18px;
    padding: 10px 12px;
    max-height: 180px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-all;
    border: 1px solid var(--lm-line);
    border-radius: 8px;
    background: var(--lm-panel);
    font: 11px/1.6 ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace;
    color: var(--lm-text);
    user-select: text;
  }
  .lm-pw-add {
    width: 100%;
  }
  .lm-pw-add .lm-field {
    flex: 1;
    min-width: 0;
    background: var(--lm-canvas);
  }
  .lm-pw-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 12px 0 18px;
    border-bottom: 1px solid var(--lm-line);
  }
  .lm-pw-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    padding: 0 5px 0 10px;
    border-radius: 99px;
    border: 1px solid var(--lm-line);
    background: var(--lm-panel);
    font: 12px ui-monospace, "Cascadia Mono", "Consolas", monospace;
    color: var(--lm-text);
  }
  .lm-pw-remove {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--lm-sub);
  }
  .lm-pw-remove:not(:disabled):hover {
    color: var(--lm-bad);
    background: var(--lm-hover);
  }
  .lm-note {
    margin: 0;
    padding: 12px 0 18px;
    font-size: 12px;
    color: var(--lm-sub);
    border-bottom: 1px solid var(--lm-line);
  }
</style>
