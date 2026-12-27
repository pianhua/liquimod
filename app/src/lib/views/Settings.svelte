<script lang="ts">
  import { onMount } from "svelte";
  import {
    api,
    isTauri,
    type ConfigDto,
    type DiagnosticStatusDto,
    type AssetSyncProgressDto,
    type StorageInfoDto,
    type CorePackageStatusDto,
    type GameInfoDto,
    type ModDto,
    type RepairDeploymentResultDto,
  } from "$lib/api";
  import { applyTheme } from "$lib/theme";
  import { toast, toastError } from "$lib/toast.svelte";
  import { open } from "@tauri-apps/plugin-dialog";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import AboutPanel from "$lib/components/AboutPanel.svelte";
  import MenuPopover, { type MenuOption } from "$lib/components/MenuPopover.svelte";
  import {
    IconSliders,
    IconGamepad,
    IconFolder,
    IconFolderOpen,
    IconRefresh,
    IconKey,
    IconSparkles,
    IconSearch,
    IconClose,
    IconCheckCircle,
    IconAlertTriangle,
    IconInfo,
    IconChevronDown,
    IconChevronRight,
  } from "$lib/components/icons";

  type TabId = "通用" | "游戏与核心" | "存储与外部源" | "更新与网络" | "解压密码" | "关于";

  const tabs: { id: TabId; icon: typeof IconSliders }[] = [
    { id: "通用", icon: IconSliders },
    { id: "游戏与核心", icon: IconGamepad },
    { id: "存储与外部源", icon: IconFolder },
    { id: "更新与网络", icon: IconRefresh },
    { id: "解压密码", icon: IconKey },
    { id: "关于", icon: IconSparkles },
  ];

  let {
    config,
    onback,
    onchanged,
    openTab,
    ondiagnose,
    onworkmode,
    ongamechanged,
    gameRunning = false,
  }: {
    config: ConfigDto | null;
    onback: () => void;
    onchanged: () => void;
    /** 可选：外部请求切换到指定标签页（id 为中文标签名，seq 变化时生效）。 */
    openTab?: { id: string; seq: number };
    /** 可选：前往诊断中心；未提供时不显示该行。 */
    ondiagnose?: () => void;
    /** 可选：切换工作模式；未提供时不显示该行。 */
    onworkmode?: (mode: "play" | "dev") => void;
    /** 可选：切换游戏成功后通知父级重置会话内视图状态。 */
    ongamechanged?: () => void;
    /** 游戏运行中：工作模式行与游戏切换禁用。 */
    gameRunning?: boolean;
  } = $props();

  const fallbackGames: GameInfoDto[] = [
    { id: "hsr", display_name: "崩坏：星穹铁道", core_package: "SRMI", asset_key: "Honkai", process_names: ["StarRail.exe"] },
    { id: "genshin", display_name: "原神", core_package: "GIMI", asset_key: "Genshin", process_names: ["GenshinImpact.exe", "YuanShen.exe"] },
  ];

  let activeTab = $state<TabId>("通用");
  let appVersion = $state("");
  let games = $state<GameInfoDto[]>([]);
  let switchingGame = $state(false);
  let switchConfirmGame = $state<GameInfoDto | null>(null);
  let switchConfirmOpen = $state(false);
  let settingsScroll = $state<HTMLDivElement | null>(null);
  let gameMenuAnchor = $state<HTMLButtonElement | null>(null);
  let gameMenuOpen = $state(false);
  let gameMenuScrollTop = 0;

  const activeGameId = $derived(config?.active_game === "genshin" ? "genshin" : "hsr");
  const gameList = $derived(games.length ? games : fallbackGames);
  const activeGame = $derived(gameList.find((g) => g.id === activeGameId) ?? fallbackGames[0]);
  const coreName = $derived(activeGame?.core_package ?? "SRMI");
  const isGenshinActive = $derived(activeGameId === "genshin");
  const assetGameLabel = $derived(isGenshinActive ? "原神" : "星铁");
  const assetSectionTitle = $derived(isGenshinActive ? "原神 角色与武器数据" : "崩坏：星穹铁道 角色数据");
  const assetSyncLabel = $derived(isGenshinActive ? "同步原神数据" : "同步星铁数据");
  const gameExeHint = $derived(isGenshinActive ? "GenshinImpact.exe 或 YuanShen.exe" : "StarRail.exe");
  const gameSwitchLocked = $derived(switchingGame || gameRunning);
  const gameMenuOptions = $derived.by((): MenuOption[] => gameList.map((game) => ({
    id: game.id,
    label: game.display_name,
    detail: `${game.core_package} 游戏核心`,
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
    if (activeTab === "游戏与核心" && !gameSwitchLocked) {
      gameMenuAnchor?.focus({ preventScroll: true });
    }
  }

  function openGameMenu() {
    gameMenuScrollTop = settingsScroll?.scrollTop ?? 0;
    gameMenuOpen = true;
  }

  $effect(() => {
    if (activeTab !== "游戏与核心" || gameSwitchLocked) gameMenuOpen = false;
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
  let busy = $state(false);
  let logText = $state("");
  let diagStatus = $state<DiagnosticStatusDto | null>(null);
  let localAssetVersion = $state<string | null>(null);
  let syncing = $state(false);
  let checkingUpdate = $state(false);
  let syncProgress = $state<AssetSyncProgressDto | null>(null);
  let detectingGame = $state(false);
  let storageInfo = $state<StorageInfoDto | null>(null);
  let storageBusy = $state(false);
  let coreStatuses = $state<CorePackageStatusDto[]>([]);
  let sourceBusy = $state(false);
  let migrateTarget = $state<string | null>(null);
  let migrateConfirmOpen = $state(false);
  let migrateWarning = $state<string | null>(null);
  let cleanupConfirmOpen = $state(false);
  let removeSourceTarget = $state<string | null>(null);
  let removeSourceConfirmOpen = $state(false);
  let removeSourceAffected = $state<number | null>(null);
  let removeSourceCounting = $state(false);
  let repairConfirmOpen = $state(false);
  let repairResult = $state<RepairDeploymentResultDto | null>(null);
  let migrateOldFailure = $state<{ failed: number; errors: string[] } | null>(null);
  let disposed = false;
  let syncProgressTimer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    let unlistenProgress: (() => void) | undefined;

    (async () => {
      try {
        const list = await api.listPasswords();
        if (disposed) return;
        passwords = list;
      } catch (e) {
        if (!disposed) toastError(String(e));
      }
      try {
        const list = await api.listGames();
        if (disposed) return;
        games = Array.isArray(list) ? list : [];
      } catch {
        if (!disposed) games = [];
      }
      try {
        const text = await api.readLog();
        if (disposed) return;
        logText = text;
      } catch {
        if (!disposed) logText = "";
      }
      try {
        const status = await api.getDiagnosticStatus();
        if (disposed) return;
        diagStatus = status;
      } catch {
        if (!disposed) diagStatus = null;
      }
      try {
        const version = await api.getLocalAssetVersion();
        if (disposed) return;
        localAssetVersion = version;
      } catch {
        if (!disposed) localAssetVersion = null;
      }
      try {
        const info = await api.getStorageInfo();
        if (disposed) return;
        storageInfo = info;
      } catch {
        if (!disposed) storageInfo = null;
      }
      try {
        const statuses = await api.getCorePackageStatus();
        if (disposed) return;
        coreStatuses = statuses;
      } catch {
        if (!disposed) coreStatuses = [];
      }

      if (isTauri() && !disposed) {
        try {
          const { listen } = await import("@tauri-apps/api/event");
          if (disposed) return;
          const unlisten = await listen<AssetSyncProgressDto>("asset-sync-progress", (e) => {
            if (!disposed) syncProgress = e.payload;
          });
          if (disposed) unlisten();
          else unlistenProgress = unlisten;
        } catch {
          // 事件监听失败不影响设置页其余数据加载
        }
      }
    })();

    return () => {
      disposed = true;
      unlistenProgress?.();
      unlistenProgress = undefined;
      clearSyncProgressTimer();
    };
  });

  onMount(() => {
    if (!isTauri()) return;
    (async () => {
      try {
        const { getVersion } = await import("@tauri-apps/api/app");
        appVersion = await getVersion();
      } catch {
        appVersion = "";
      }
    })();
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

  async function pickTheme(t: string) {
    try {
      const c = await api.setTheme(t);
      applyTheme(c.theme);
      onchanged();
    } catch (e) {
      toastError(String(e));
    }
  }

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
    if (sourceBusy) return;
    if (!isTauri()) {
      toastError("浏览器预览不支持原生目录选择，请在桌面版操作");
      return;
    }
    try {
      const path = await open({ directory: true, title: "选择外部 Mod 源目录" });
      if (typeof path !== "string" || !path.trim()) return;
      sourceBusy = true;
      await api.addModSource(path);
      toast("外部 Mod 源已连接；源文件不会被复制或删除");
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
    if (sourceBusy) return;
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
    if (!source || sourceBusy) return;
    sourceBusy = true;
    try {
      await api.removeModSource(source);
      toast("已解除外部 Mod 源连接，源文件未删除");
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
    if (storageBusy) return;
    if (!isTauri()) {
      toastError("浏览器预览不支持原生目录选择，请在桌面版操作");
      return;
    }
    try {
      const path = await open({ directory: true, title: "选择 LiquiMod 数据存储盘符或文件夹" });
      if (typeof path !== "string" || !path.trim()) return;
      migrateTarget = path;
      migrateConfirmOpen = true;
    } catch (e) {
      toastError(`存储迁移失败：${e}`);
    }
  }

  async function confirmMigrateStorage() {
    const path = migrateTarget;
    migrateTarget = null;
    if (!path || storageBusy) return;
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
      diagStatus = await api.getDiagnosticStatus().catch(() => null);
      onchanged();
    } catch (e) {
      toastError(`存储迁移失败：${e}`);
    } finally {
      storageBusy = false;
    }
  }

  function requestCleanupPreviousStorage() {
    if (storageBusy || !storageInfo?.previous_library_root) return;
    cleanupConfirmOpen = true;
  }

  async function confirmCleanupPreviousStorage() {
    if (storageBusy) return;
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

  async function pickExe(which: "game") {
    if (!isTauri()) {
      toastError("浏览器预览不支持原生文件选择，请在桌面版操作");
      return;
    }
    try {
      const path = await open({
        directory: false,
        title: "选择游戏主程序",
        filters: [{ name: "可执行文件", extensions: ["exe"] }],
      });
      if (typeof path === "string") {
        await api.chooseGameExe(path);
        toast("已更新路径");
        diagStatus = await api.getDiagnosticStatus().catch(() => null);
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

  function requestRepairDeployment() {
    if (busy || gameRunning || !diagStatus?.mods_dir_configured) return;
    repairConfirmOpen = true;
  }

  async function handleRepairDeployment() {
    if (busy || gameRunning) return;
    repairConfirmOpen = false;
    busy = true;
    repairResult = null;
    try {
      const result = await api.repairDeployment();
      repairResult = result;
      if (result.remaining_attention === 0 && result.pending_operations === 0) {
        toast(`Mod 部署已重新对账：已处理 ${result.repaired_mods} 个 Mod`);
      } else {
        toastError(
          `已检查 ${result.attempted_mods} 个 Mod，修复 ${result.repaired_mods} 个；仍有 ${result.remaining_attention} 个需处理${result.pending_operations > 0 ? `，${result.pending_operations} 个待处理操作` : ""}`,
        );
      }
      diagStatus = await api.getDiagnosticStatus().catch(() => null);
      onchanged();
    } catch (e) {
      toastError(`Mod 部署修复失败：${e}`);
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

  function checkLabel(state: string): string {
    if (state === "pass") return "通过";
    if (state === "fail") return "需要处理";
    if (state === "warn") return "注意";
    return "未确认";
  }

  function diagCheckIcon(state: string) {
    if (state === "pass") return IconCheckCircle;
    if (state === "warn" || state === "fail") return IconAlertTriangle;
    return IconInfo;
  }

  function diagCheckClass(state: string): string {
    if (state === "pass") return "lm-enabled";
    if (state === "fail" || state === "warn") return "lm-warning";
    return "";
  }

  async function handleCheckAssetUpdate() {
    if (checkingUpdate || syncing) return;
    checkingUpdate = true;
    try {
      const res = await api.checkGameAssetsUpdate(activeGame?.asset_key ?? "Honkai");
      if (res.has_update) {
        toast(`发现${assetGameLabel}数据新版本：${res.remote_version}，点击「${assetSyncLabel}」即可更新`);
      } else {
        toast(`当前${assetGameLabel}数据已是最新版本 (${res.local_version || "内嵌"})`);
      }
    } catch (e) {
      toastError(`检查更新失败：${e}`);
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
    if (syncing || busy) return;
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
      const res = await api.syncGameAssets(activeGame?.asset_key ?? "Honkai");
      localAssetVersion = res.version;
      toast(`${assetGameLabel}${isGenshinActive ? "角色与武器数据" : "角色数据"}同步完成！版本: ${res.version}`);
      onchanged();
    } catch (e) {
      toastError(`数据同步失败：${e}`);
    } finally {
      syncing = false;
      clearSyncProgressTimer();
      if (!disposed) {
        syncProgressTimer = setTimeout(() => {
          syncProgressTimer = undefined;
          syncProgress = null;
        }, 4000);
      }
    }
  }

  let srmiRelease = $state<import("$lib/api").MigotoReleaseInfoDto | null>(null);
  let xxmiRelease = $state<import("$lib/api").MigotoReleaseInfoDto | null>(null);
  let checkingSrmi = $state(false);
  let checkingXxmi = $state(false);
  let installingCore = $state<"SRMI" | "GIMI" | "XXMI" | null>(null);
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
    if (detectingGame) return;
    detectingGame = true;
    try {
      const found = await api.autoDetectGameExe();
      if (found) {
        await api.chooseGameExe(found);
        toast(`✨ 成功探测到游戏路径：${found}`);
        diagStatus = await api.getDiagnosticStatus().catch(() => null);
        onchanged();
      } else {
        toastError(`未能在常见目录或运行日志中找到 ${gameExeHint}，请手动选择`);
      }
    } catch (e) {
      toastError(`探测失败：${e}`);
    } finally {
      detectingGame = false;
    }
  }

  async function handleInitMigoto() {
    if (gameRunning) {
      toastError("游戏运行中，退出后可初始化或修复入口");
      return;
    }
    try {
      await api.switchToManagedMigoto();
      toast("✨ 已初始化 LiquiMod 本地 3DMigoto 运行入口！");
      diagStatus = await api.getDiagnosticStatus().catch(() => null);
      onchanged();
    } catch (e) {
      toastError(`切换失败：${e}`);
    }
  }

  async function handleCheckSrmiUpdate() {
    if (checkingSrmi || installingCore) return;
    checkingSrmi = true;
    try {
      const rel = await api.checkMigotoUpdate();
      srmiRelease = rel;
      if (config?.migoto_version && rel.tag_name && config.migoto_version.trim().toLowerCase() === rel.tag_name.trim().toLowerCase()) {
        toast(`${coreName} 当前已是最新版本 (${rel.tag_name})`);
      } else {
        toast(`✨ 查找到 ${coreName} 最新 Release：${rel.tag_name || rel.name}`);
      }
    } catch (e) {
      toastError(`检查 ${coreName} 更新失败：${e}`);
    } finally {
      checkingSrmi = false;
    }
  }

  async function refreshCoreStatuses() {
    coreStatuses = await api.getCorePackageStatus().catch(() => []);
  }

  async function handleCheckXxmiUpdate() {
    if (checkingXxmi || checkingSrmi || installingCore) return;
    checkingXxmi = true;
    try {
      xxmiRelease = await api.checkXxmiUpdate();
      toast(`XXMI 官方套件：${xxmiRelease.tag_name || xxmiRelease.name}`);
    } catch (e) {
      toastError(`检查 XXMI 更新失败：${e}`);
    } finally {
      checkingXxmi = false;
    }
  }

  async function installCore(packageName: "SRMI" | "GIMI" | "XXMI") {
    if (installingCore) return;
    installingCore = packageName;
    try {
      if (packageName === "SRMI") await api.installSrmiUpdate();
      else if (packageName === "GIMI") await api.installGimiUpdate();
      else await api.installXxmiUpdate();
      await refreshCoreStatuses();
      toast(`${packageName} 官方核心已安装并完成签名校验`);
      onchanged();
    } catch (e) {
      toastError(`${packageName} 核心安装失败：${e}`);
    } finally {
      installingCore = null;
    }
  }

  function requestSwitchGame(game: GameInfoDto) {
    if (game.id === activeGameId || switchingGame) return;
    if (gameRunning) {
      toastError("游戏运行中，退出后可切换游戏");
      return;
    }
    switchConfirmGame = game;
    switchConfirmOpen = true;
  }

  async function reloadGameScopedData() {
    try {
      diagStatus = await api.getDiagnosticStatus();
    } catch {
      diagStatus = null;
    }
    try {
      localAssetVersion = await api.getLocalAssetVersion();
    } catch {
      localAssetVersion = null;
    }
    try {
      storageInfo = await api.getStorageInfo();
    } catch {
      storageInfo = null;
    }
    try {
      coreStatuses = await api.getCorePackageStatus();
    } catch {
      coreStatuses = [];
    }
  }

  async function confirmSwitchGame() {
    const target = switchConfirmGame;
    switchConfirmGame = null;
    if (!target || switchingGame) return;
    if (gameRunning) {
      toastError("游戏运行中，退出后可切换游戏");
      return;
    }
    switchingGame = true;
    try {
      await api.switchGame(target.id);
      srmiRelease = null;
      xxmiRelease = null;
      toast(`已切换到《${target.display_name}》`);
      ongamechanged?.();
      onchanged();
      await reloadGameScopedData();
    } catch (e) {
      toastError(`切换游戏失败：${e}`);
    } finally {
      switchingGame = false;
    }
  }

  async function handleMigrateOldMigoto() {
    if (gameRunning) {
      toastError("游戏运行中，退出后可迁移旧版 Mod");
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

<PageHeading title="设置" back={onback} />

<div class="lm-settings">
  <div class="lm-subnav" role="tablist" aria-label="设置分类">
    {#each tabs as tab (tab.id)}
      {@const TabIcon = tab.icon}
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === tab.id}
        aria-current={activeTab === tab.id ? "page" : undefined}
        class="lm-navitem"
        class:lm-active={activeTab === tab.id}
        onclick={() => (activeTab = tab.id)}
      >
        <TabIcon size={17} duotone={false} />
        <span>{tab.id}</span>
      </button>
    {/each}
  </div>

  <div
    class="lm-scroll"
    bind:this={settingsScroll}
    onscroll={() => {
      if (gameMenuOpen && settingsScroll?.scrollTop !== gameMenuScrollTop) closeGameMenu();
    }}
  >
    <div class="lm-sheet">
      {#if activeTab === "关于"}
        <AboutPanel />
      {:else}
        <h2>{activeTab}</h2>

        {#if activeTab === "通用"}
          <div class="lm-setting">
            <div>
              <b>界面主题</b>
              <p>选择高对比度亮色、纯净深色或跟随系统。</p>
            </div>
            <div>
              <div class="lm-segment" role="group" aria-label="界面主题">
                {#each [["auto", "跟随系统"], ["light", "亮色"], ["dark", "暗色"]] as [value, label] (value)}
                  <button type="button" aria-pressed={config?.theme === value} onclick={() => pickTheme(value)}>
                    {label}
                  </button>
                {/each}
              </div>
            </div>
          </div>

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

          <div class="lm-setting">
            <div>
              <b>多 Mod 风险提示</b>
              <p>同一角色启用两个及以上 Mod 时显示黄灯与详情提示。</p>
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
                onkeydown={(e) => e.key === "Enter" && saveCatName()}
              />
              <button
                type="button"
                class="lm-primary"
                disabled={!catNameDraft.trim() || catNameDraft.trim() === config?.character_category_name}
                onclick={saveCatName}
              >保存</button>
            </div>
          </div>
          {#if ondiagnose}
            <div class="lm-setting">
              <div>
                <b>诊断中心</b>
                <p>检查运行环境与部署状态。</p>
              </div>
              <div>
                <button type="button" class="lm-plain" onclick={() => ondiagnose?.()}>
                  前往诊断
                  <IconChevronRight size={14} />
                </button>
              </div>
            </div>
          {/if}
        {:else if activeTab === "游戏与核心"}
          <div class="lm-setting">
            <div>
              <b>当前游戏</b>
              <p>每个游戏使用独立的 Mod 仓库与运行配置。</p>
              {#if gameRunning}<p id="game-switch-lock" class="lm-setting-notice">游戏运行中，退出后可切换游戏。</p>{/if}
            </div>
            <div>
              <button
                bind:this={gameMenuAnchor}
                type="button"
                class="lm-game-trigger"
                aria-label={`切换游戏，当前为${activeGame.display_name}`}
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
                  <small>{switchingGame ? "切换中…" : `${coreName} 游戏核心`}</small>
                </span>
                <IconChevronDown size={14} class="lm-game-caret" />
              </button>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>游戏主程序</b>
              <p class="lm-path" title={config?.game_exe ?? "未配置"}>{config?.game_exe ?? "未配置"}</p>
            </div>
            <div class="lm-row-actions">
              <button
                type="button"
                class="lm-outline"
                disabled={detectingGame}
                onclick={autoDetectGame}
                title={`自动从注册表和运行日志嗅探 ${gameExeHint}`}
              >
                {#if detectingGame}
                  <IconRefresh size={14} class="lm-spin" />
                  <span>探测中…</span>
                {:else}
                  <IconSearch size={14} />
                  <span>自动探测</span>
                {/if}
              </button>
              {#if config?.game_exe}
                <button
                  type="button"
                  class="lm-outline lm-icon"
                  title="在资源管理器中定位"
                  aria-label="打开游戏主程序所在目录"
                  onclick={() => config?.game_exe && api.openPathInExplorer(config.game_exe)}
                >
                  <IconFolderOpen size={15} />
                </button>
              {/if}
              <button type="button" class="lm-outline" onclick={() => pickExe("game")}>选择…</button>
            </div>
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
          <div class="lm-setting">
            <div>
              <b>XXMI 原生 Hook 核心</b>
              <p>启动 Mod 时由 3dmloader.dll 直接挂钩游戏进程，不再弹出或依赖 3DMigoto Loader.exe。</p>
              {#if srmiRelease}
                <p>最新 {coreName}：{srmiRelease.tag_name || srmiRelease.name} · 下载包签名已由后端校验。</p>
              {/if}
              {#if xxmiRelease}
                <p>最新 XXMI：{xxmiRelease.tag_name || xxmiRelease.name} · 下载包签名已由后端校验。</p>
              {/if}
            </div>
            <div class="lm-row-actions">
              <button
                type="button"
                class="lm-outline"
                disabled={checkingSrmi || installingCore !== null}
                onclick={handleCheckSrmiUpdate}
              >{checkingSrmi ? "检查中…" : `检查 ${coreName} 更新`}</button>
              <button
                type="button"
                class="lm-outline"
                disabled={checkingXxmi || installingCore !== null}
                onclick={handleCheckXxmiUpdate}
              >{checkingXxmi ? "检查中…" : "检查 XXMI 更新"}</button>
              <button
                type="button"
                class="lm-primary"
                disabled={installingCore !== null}
                onclick={() => installCore("XXMI")}
              >{installingCore === "XXMI" ? "安装中…" : "安装 / 修复"}</button>
            </div>
          </div>

          {#each coreStatuses as status (status.package)}
            <div class="lm-setting">
              <div>
                <b>{status.package} 官方套件</b>
                <p class="lm-path" title={status.package_dir}>
                  {compactPath(status.package_dir)} · 版本 {status.installed_version ?? "未安装"}
                </p>
              </div>
              <div class="lm-row-actions">
                <small class={status.ready ? "lm-enabled" : "lm-warning"}>
                  {status.ready ? "已就绪" : "缺少文件"}
                </small>
                <button
                  type="button"
                  class="lm-outline"
                  disabled={installingCore !== null}
                  onclick={() => installCore(status.package)}
                >{installingCore === status.package ? "处理中…" : "修复"}</button>
              </div>
            </div>
          {/each}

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
                bind:value={delayDraft}
                onchange={saveDelay}
              />
              <span class="lm-ms">{delayDraft} ms</span>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>F10 游戏内热刷新</b>
              <p>运行期仅在用户点击顶部热重载按钮或 F10 时发送。</p>
            </div>
            <div>
              <small class={diagStatus?.helper_ready ? "lm-enabled" : "lm-warning"}>
                {diagStatus?.helper_ready ? "就绪" : "未启动/缺组件"}
              </small>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>3Dmigoto 关联</b>
              <p>运行入口由 LiquiMod 托管并创建标准 Junction。</p>
            </div>
            <div>
              <small class={diagStatus?.mods_dir_configured ? "lm-enabled" : "lm-warning"}>
                {diagStatus?.mods_dir_configured ? "已配置" : "未配置"}
              </small>
            </div>
          </div>

          {#if diagStatus}
            {#each diagStatus.checks as check (check.id)}
              {@const CheckIcon = diagCheckIcon(check.state)}
              <div class="lm-setting">
                <div>
                  <b><CheckIcon size={16} />{check.label}</b>
                  <p>{check.detail}</p>
                  {#if check.remediation}
                    <p>建议：{check.remediation}</p>
                  {/if}
                </div>
                <div class="lm-row-actions">
                  <small class={diagCheckClass(check.state)}>{checkLabel(check.state)}</small>
                  {#if check.id === "webview2" && check.state === "fail"}
                    <button type="button" class="lm-outline" onclick={openWebView2Download}>
                      打开 WebView2 下载页
                    </button>
                  {/if}
                </div>
              </div>
            {/each}

            {#if diagStatus.filesystem || diagStatus.deploy_strategy}
              <div class="lm-setting">
                <div>
                  <b>运行环境</b>
                  <p>
                    文件系统：{diagStatus.filesystem ?? "未检测"} · 部署模式：{diagStatus.deploy_strategy ?? "未确认"}
                  </p>
                </div>
                <div><small class="lm-enabled">只读检查</small></div>
              </div>
            {/if}

            {#if diagStatus.defender_command}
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
              <b>Mod 部署修复</b>
              <p>按数据库 enabled 状态重新对账部署入口；未知路径不会被删除。</p>
            </div>
            <div>
              <button
                type="button"
                class="lm-outline"
                disabled={busy || gameRunning || !diagStatus?.mods_dir_configured}
                title={gameRunning ? "游戏运行中，退出后可修复 Mod 部署" : undefined}
                onclick={requestRepairDeployment}
              >修复 Mod 部署</button>
            </div>
          </div>

          {#if repairResult}
            <div class="lm-setting">
              <div>
                <b
                  class={repairResult.remaining_attention === 0 && repairResult.pending_operations === 0
                    ? "lm-enabled"
                    : "lm-warning"}
                >
                  {repairResult.remaining_attention === 0 && repairResult.pending_operations === 0
                    ? "部署对账完成"
                    : "部署仍有待处理项"}
                </b>
                <p>
                  已检查 {repairResult.attempted_mods} 个 Mod · 已修复 {repairResult.repaired_mods} 个 · 仍需关注 {repairResult.remaining_attention} 个 · 待处理操作 {repairResult.pending_operations} 个
                </p>
                {#if repairResult.remaining_attention > 0 || repairResult.pending_operations > 0}
                  <p>请检查具体 Mod 状态后重试修复。</p>
                {/if}
              </div>
            </div>
          {/if}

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
        {:else if activeTab === "存储与外部源"}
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
              <button type="button" class="lm-outline" disabled={storageBusy} onclick={pickStorageRoot}>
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
                <p>请检查“游戏与核心”中的 3Dmigoto 关联与 Mod 部署修复。</p>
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
                <button type="button" class="lm-outline lm-danger" disabled={storageBusy} onclick={requestCleanupPreviousStorage}>
                  清理旧仓库
                </button>
              </div>
            </div>
          {/if}

          <div class="lm-setting">
            <div>
              <b>3Dmigoto Mods 目录</b>
              <p class="lm-path" title={config?.mods_dir ?? "未初始化"}>
                {compactPath(config?.mods_dir, config?.storage_root)}
              </p>
              <p>此目录只保存 Junction 入口，不保存真实 Mod 文件；真实 Mod 可来自 Library 或任意已连接的外部源。</p>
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
                disabled={gameRunning}
                title={gameRunning ? "游戏运行中，退出后可初始化或修复入口" : undefined}
                onclick={handleInitMigoto}
              >
                {config?.mods_dir ? "修复入口" : "初始化"}
              </button>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>外部 Mod 源</b>
              <p>仅建立索引并保留源文件，解除连接不会删除源文件。</p>
            </div>
            <div>
              <button type="button" class="lm-primary" disabled={sourceBusy} onclick={addModSource}>
                {sourceBusy ? "处理中…" : "添加目录"}
              </button>
            </div>
          </div>

          {#if config?.mod_sources?.length}
            {#each config.mod_sources as source (source)}
              <div class="lm-setting">
                <div>
                  <b class="lm-path" title={source}>{source}</b>
                  <p>已连接 · 仅建立索引，不复制或删除源文件。</p>
                </div>
                <div>
                  <button
                    type="button"
                    class="lm-outline lm-danger"
                    aria-label={`解除外部 Mod 源 ${source}`}
                    disabled={sourceBusy}
                    onclick={() => requestRemoveModSource(source)}
                  >解除</button>
                </div>
              </div>
            {/each}
          {:else}
            <p class="lm-note">尚未添加外部源。应用内安装的 Mod 默认保存在当前数据根下的 Library。</p>
          {/if}

          <div class="lm-setting">
            <div>
              <b>LiquiMod 核心仓库（Library）</b>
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
                disabled={gameRunning}
                title={gameRunning ? "游戏运行中，退出后可迁移旧版 Mod" : undefined}
                onclick={handleMigrateOldMigoto}
              >迁移旧版 Mod</button>
            </div>
          </div>
        {:else if activeTab === "更新与网络"}
          <div class="lm-setting">
            <div>
              <b>LiquiMod</b>
              <p>当前运行版本读取自程序本身。</p>
            </div>
            <div>
              <small class="lm-version">{appVersion ? `v${appVersion}` : "—"}</small>
            </div>
          </div>

          <div class="lm-setting">
            <div>
              <b>{assetSectionTitle}</b>
              <p>当前版本：<span class="lm-version">{localAssetVersion || "内嵌预置版本"}</span></p>
            </div>
            <div class="lm-row-actions">
              <button
                type="button"
                class="lm-outline"
                disabled={checkingUpdate || syncing}
                onclick={handleCheckAssetUpdate}
              >{checkingUpdate ? "检查中…" : "检查更新"}</button>
              <button
                type="button"
                class="lm-primary"
                disabled={syncing || checkingUpdate}
                onclick={handleSyncAssets}
              >{syncing ? "正在同步…" : assetSyncLabel}</button>
            </div>
          </div>

          {#if syncProgress}
            <div class="lm-progress" role="status">
              <div class="lm-progress-head">
                <span>{syncProgress.message}</span>
                <span>{syncProgress.percent}%</span>
              </div>
              <div class="lm-progress-bar">
                <div class="lm-progress-fill" style="width: {syncProgress.percent}%"></div>
              </div>
            </div>
          {/if}

          <div class="lm-setting">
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
        {:else if activeTab === "解压密码"}
          <div class="lm-setting">
            <div>
              <b>解压密码本</b>
              <p>安装加密压缩包时将自动轮询密码本，无需每次重复输入。</p>
            </div>
            <div class="lm-pw-add">
              <input
                bind:value={newPassword}
                placeholder="添加解压密码…"
                aria-label="添加解压密码"
                class="lm-field"
                onkeydown={(e) => e.key === "Enter" && addPassword()}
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
            <div class="lm-pw-list">
              {#each passwords as p (p)}
                <span class="lm-pw-chip">
                  <span>{p}</span>
                  <button
                    type="button"
                    class="lm-pw-remove"
                    aria-label={`移除密码 ${p}`}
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
        {/if}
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

<Dialog
  bind:open={repairConfirmOpen}
  title="修复 Mod 部署"
  confirmLabel="确认修复"
  onconfirm={handleRepairDeployment}
>
  <p>将按数据库中的启用状态重新对账 3DMigoto Mods 目录的 Junction 入口。</p>
  <p style="margin-top: 10px">
    未知目录、未知 Junction 和外部源文件不会被删除或接管；游戏运行期间不可执行。
  </p>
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
      切换后将使用《{switchConfirmGame.display_name}》独立的 Mod 仓库、3Dmigoto 工作区与 {switchConfirmGame.core_package} 核心套件。
    </p>
    <p style="margin-top: 10px">
      请先退出正在运行的游戏；当前游戏的仓库与配置会保留，可随时切回。
    </p>
  {/if}
</Dialog>

{#if gameMenuOpen && activeTab === "游戏与核心" && !gameSwitchLocked}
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
  .lm-subnav {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .lm-subnav .lm-navitem {
    margin-bottom: 0;
  }
  .lm-row-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .lm-game-trigger {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 9px;
    width: 216px;
    max-width: 100%;
    min-height: 48px;
    padding: 5px 9px;
    text-align: left;
    border: 1px solid var(--lm-border);
    border-radius: 9px;
    background: var(--lm-panel);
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
    width: 170px;
  }
  .lm-alias-input {
    flex: 1;
    min-width: 0;
    height: 33px;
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
  .lm-inline-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    margin-top: 8px;
  }
  .lm-inline-fields .lm-field {
    height: 33px;
    background: var(--lm-canvas);
    font-size: 12px;
  }
  .lm-progress {
    margin: 0 0 18px;
    padding: 10px 12px;
    border: 1px solid var(--lm-line);
    border-radius: 8px;
    background: var(--lm-panel);
  }
  .lm-progress-head {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-progress-bar {
    margin-top: 8px;
    height: 5px;
    border-radius: 99px;
    background: var(--lm-line);
    overflow: hidden;
  }
  .lm-progress-fill {
    height: 100%;
    border-radius: inherit;
    background: var(--lm-accent);
    transition: width 0.3s;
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
    height: 33px;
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
  .lm-version {
    color: var(--lm-text);
    font-variant-numeric: tabular-nums;
  }
</style>
