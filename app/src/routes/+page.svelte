<script lang="ts">
  import { normalizeGame, gameNames, supportsRuntime } from "$lib/games";
  import { onMount, tick, untrack } from "svelte";
  import { provideTags } from "$lib/tagStore.svelte";
  import { provideManagement, tools } from "$lib/management/store.svelte";
  import Management from "$lib/management/Management.svelte";
  import { buildSearchResults } from "$lib/search";
  import { emptyConditions } from "$lib/tags";
  import TagDialog from "$lib/components/TagDialog.svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { open } from "@tauri-apps/plugin-dialog";
  import { emit, listen } from "@tauri-apps/api/event";
  import {
    api,
    isTauri,
    type CategoryDto,
    type CharacterSummary,
    type ConfigDto,
    type ModDto,
    type ModIndexDto,
    type CharacterSortOption,
    type WeaponSummary,
    clearCharacterImageCache,
  } from "$lib/api";
  import { toast, toastError } from "$lib/toast.svelte";
  import {
    applyTheme, rememberTheme, resolveAppearance,
    type Appearance, type ThemeChoice, type ThemePreferences,
  } from "$lib/theme";
  import { changeAppearance } from "$lib/glassMotion";
  import { preparePortraitReturn } from "$lib/portraitMotion";
  import { isExternalOffline, viewKey, type EnabledFilter, type ModSort, type View } from "$lib/view";
  import { dispatchEscape, notifyPopoverOpened } from "$lib/esc";
  import { provideLibrary } from "$lib/libraryContext";
  import { importProgress, installJobs, installReviewed, installSingle, type ReviewedInstall } from "$lib/install.svelte";
  import { ImportBatch } from "$lib/importBatch.svelte";
  import { managedImportOptions, type ImportAction } from "$lib/importReview";
  import ImportReview from "$lib/components/ImportReview.svelte";
  import InstallOverlay from "$lib/components/InstallOverlay.svelte";
  import TitleBar from "$lib/components/TitleBar.svelte";
  import Sidebar from "$lib/components/Sidebar.svelte";
  import { IconUpload } from "$lib/components/icons";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import CollectionStatus from "$lib/components/CollectionStatus.svelte";
  import MenuPopover, { type MenuOption } from "$lib/components/MenuPopover.svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import SelectField from "$lib/components/SelectField.svelte";
  import InlineNotice from "$lib/components/InlineNotice.svelte";
  import SearchOverlay from "$lib/components/SearchOverlay.svelte";
  import type { SearchAction } from "$lib/search";
  import CharacterGrid from "$lib/views/CharacterGrid.svelte";
  import CharacterDetail from "$lib/views/CharacterDetail.svelte";
  import WeaponGrid from "$lib/views/WeaponGrid.svelte";
  import { weaponTypeLabel } from "$lib/elements";
  import Settings from "$lib/views/Settings.svelte";
  import DiagnosticsCenter from "$lib/views/DiagnosticsCenter.svelte";
  import ModCardGrid from "$lib/components/ModCardGrid.svelte";
  import ContextMenu, { type MenuItem } from "$lib/components/ContextMenu.svelte";
  import {
    buildCategoryMenuItems,
    dropCategoryFromView,
    renameCategoryInView,
    viewUsesCategory,
  } from "$lib/categoryMenu";

  let config = $state<ConfigDto | null>(null);
  let homeCharacters = $state<CharacterSummary[]>([]);
  let characters = $state<CharacterSummary[]>([]);
  let pendingFavorites = $state.raw(new SvelteSet<string>());
  let weapons = $state<WeaponSummary[]>([]);
  let categories = $state<CategoryDto[]>([]);
  let view = $state<View>({ kind: "home" });
  let viewMods = $state<ModDto[]>([]);
  let query = $state("");
  let searchOpen = $state(false);
  let modIndex = $state<ModIndexDto[]>([]);
  let modIndexLoading = $state(false);
  let modIndexError = $state("");
  // 仅记录已请求或已缓存的版本。失败时允许下次打开重试，不触发响应式刷新。
  let requestedIndexRevision = -1;
  let indexRevision = $state(0);
  let modIndexSeq = 0;
  let sort = $state<ModSort>("recent");
  let charSort = $state<CharacterSortOption>("default");
  let weaponSort = $state<CharacterSortOption>("default");
  let compactLibrary = $state(false);
  let enabledFilter = $state<EnabledFilter>("all");
  let conditions = $state.raw(emptyConditions());
  let showSettings = $state(false);
  let showDiagnostics = $state(false);
  let error = $state("");
  let dragHover = $state(false);
  let gameRunning = $state(false);
  let gameStatusVersion = 0;
  let libraryRevision = $state(0);
  let launchBusy = $state(false);
  let launchStage = $state("");
  let windowMaximized = $state(false);
  let sidebarCollapsed = $state(false);
  let resolvedTheme = $state<"light" | "dark">("dark");
  let themePending = $state(false);
  let themeRevision = 0;
  let settingsTabRequest = $state<{ id: string; seq: number } | undefined>(undefined);
  let diagnosticsInitialSection = $state<"environment" | "deployment" | undefined>();
  let tabSeq = 0;

  let charCatName = $derived(config?.character_category_name ?? "角色");
  let charGridTitle = $derived(view.kind === "type" ? view.name : charCatName);
  let favCount = $derived(homeCharacters.filter((c) => c.is_favorite).length);
  const activeGame = $derived(normalizeGame(config?.active_game));
  const resourceOnly = $derived(!supportsRuntime(activeGame));
  const libraryIdentity = $derived(JSON.stringify([activeGame, config?.library_root]));
  provideLibrary({
    get identity() { return libraryIdentity; },
    get revision() { return indexRevision; },
    get resourceOnly() { return resourceOnly; },
  });
  const tagStore = provideTags();
  const management = provideManagement();
  const displayNames = $derived(new Map([...homeCharacters, ...weapons].map((item) => [item.internal_name, item.display_name])));
  function openQuick() {
    void api.openQuick().catch((e) => toastError(String(e)));
  }

  $effect(() => {
    if (!isTauri() || !config) return;
    void libraryIdentity;
    void indexRevision;
    void config.warn_multiple_mods;
    void config.mods_dir;
    void tagStore.tags;
    const timer = window.setTimeout(() => void emit("quick-invalidated").catch(console.error), 100);
    return () => clearTimeout(timer);
  });

  function locateMod(mod: ModIndexDto) {
    const hit = buildSearchResults({ query: "", scope: "mod", characters: homeCharacters, weapons,
      categories, mods: [mod], actions: [] })[0];
    if (hit?.activation.kind !== "navigate") return;
    management.section = null;
    void navigate(hit.activation.view, mod.name);
  }
  $effect(() => {
    // 仅切换仓库或索引刷新时重读，避免每次导航和保存偏好都重新传输标签。
    void libraryIdentity;
    void indexRevision;
    untrack(() => {
      const scope = config ? { game: activeGame, library_root: config.library_root } : null;
      void tagStore.sync(scope);
      void management.sync(scope);
    });
  });
  const gameName = $derived(gameNames[activeGame]);
  let weaponCategoryId = $derived(categories.find((c) => c.kind === "weapon")?.id ?? null);
  // 角色与武器详情共用详情页内的配置提示和目录选择按钮。
  let showSetupNotice = $derived(
    !resourceOnly && config && !config.mods_dir && view.kind !== "character" && view.kind !== "weapon",
  );

  let isCharGrid = $derived.by((): boolean => {
    const v = view;
    if (v.kind === "home" || v.kind === "favorites") return true;
    if (v.kind === "type") {
      const cat = categories.find((c) => c.id === v.id);
      return cat?.kind === "lightcone" || cat?.kind === "portrait";
    }
    return false;
  });

  let isWeaponGrid = $derived.by((): boolean => {
    const v = view;
    if (v.kind !== "type") return false;
    const cat = categories.find((c) => c.id === v.id);
    return cat?.kind === "weapon";
  });

  let selectedWeapon = $derived.by((): WeaponSummary | null => {
    const v = view;
    if (v.kind !== "weapon") return null;
    return (
      weapons.find((w) => w.internal_name === v.name) ?? {
        internal_name: v.name,
        display_name: v.display,
        image: null,
        total: 0,
        enabled: 0,
        weapon_type: null,
        rarity: null,
      }
    );
  });

  let selectedWeaponAsCharacter = $derived.by((): CharacterSummary | null => {
    const w = selectedWeapon;
    if (!w) return null;
    return {
      internal_name: w.internal_name,
      display_name: w.display_name,
      image: w.image,
      total: w.total,
      enabled: w.enabled,
      rarity: w.rarity,
    };
  });

  let selectedWeaponMeta = $derived.by((): string => {
    const w = selectedWeapon;
    if (!w) return "";
    return [weaponTypeLabel(w.weapon_type), w.rarity ? `${w.rarity}★` : ""]
      .filter(Boolean)
      .join(" · ");
  });

  let selectedCharacter = $derived.by((): CharacterSummary | null => {
    const v = view;
    if (v.kind !== "character") return null;
    return (
      characters.find((c) => c.internal_name === v.name) ?? {
        internal_name: v.name,
        display_name: v.display,
        image: null,
        total: 0,
        enabled: 0,
      }
    );
  });

  const searchPlaceholder = $derived.by((): string => {
    if (view.kind === "character") return "搜索当前角色的 Mod";
    if (view.kind === "weapon") return "搜索当前武器的 Mod";
    if (isWeaponGrid) return "搜索武器";
    if (view.kind === "type") return isCharGrid ? "搜索当前分类" : "搜索当前分类的 Mod";
    return "搜索角色";
  });

  let searchActions = $derived.by(
    (): SearchAction[] => [
      {
        id: "home",
        label: "返回角色库",
        detail: "查看全部角色",
        meta: "页面",
        icon: "home",
        keywords: "角色库 首页 角色 home",
        run: () => void navigate({ kind: "home" }),
      },
      {
        id: "favorites",
        label: "我的收藏",
        detail: "只显示收藏的角色",
        meta: "页面",
        icon: "favorite",
        keywords: "收藏 喜欢 favorites",
        run: () => void navigate({ kind: "favorites" }),
      },
      {
        id: "settings",
        label: "打开设置",
        detail: "游戏配置、运行组件、Mod 与存储…",
        meta: "页面",
        icon: "settings",
        keywords: "设置 偏好 外观 主题 配置 游戏 核心 存储 外部源 更新 网络 解压 密码 关于 settings",
        run: () => openSettings(),
      },
      {
        id: "quick",
        label: "打开置顶小窗",
        detail: "搜索、预览和切换 Mod",
        meta: "窗口",
        icon: "settings",
        keywords: "迷你窗口 浮窗 桌面 小窗 overlay quick",
        run: openQuick,
      },
      {
        id: "preferences",
        label: "通用偏好",
        detail: "界面主题、常用快捷键、风险提示与解压密码",
        meta: "设置",
        icon: "settings",
        keywords: "托盘 常驻 小窗快捷键 键盘 快捷方式 外观 视觉风格 液态玻璃 经典 实验性 glass preferences shortcuts keyboard",
        run: () => openSettings("通用偏好"),
      },
      {
        id: "diagnostics",
        label: resourceOnly ? "查看仓库状态" : "打开诊断中心",
        detail: resourceOnly ? "仓库位置、容量和外部来源" : "检查部署、外部源与 Mod 状态",
        meta: "页面",
        icon: "diagnostics",
        keywords: "诊断 修复 检查 健康 diagnostics",
        run: () => openDiagnostics(),
      },
      {
        id: "theme",
        label: "切换明暗主题",
        detail: "在深色与浅色之间切换",
        meta: resolvedTheme === "dark" ? "切到浅色" : "切到深色",
        icon: "theme",
        keywords: "主题 外观 深色 浅色 暗色 亮色 切换 theme",
        run: () => void toggleTheme(),
      },
      {
        id: "rescan",
        label: "重新扫描库",
        detail: "对齐磁盘文件与索引（F5）",
        meta: "F5",
        icon: "rescan",
        keywords: "扫描 刷新 重扫 同步 rescan f5",
        run: () => void handleRescanLibrary(),
      },
      ...tools.map((tool): SearchAction => ({
        id: "library-" + tool.id,
        label: tool.label,
        detail: tool.hint,
        meta: "仓库管理",
        icon: "category",
        keywords: "仓库管理 " + tool.label,
        run: () => management.open(tool.id),
      })),
    ],
  );

  // ── 滚动记忆：display:none 会重置 scrollTop，按视图显式保存/恢复 ──
  let contentEl = $state<HTMLDivElement | null>(null);
  const scrollMem = new Map<string, number>();
  const gridFilters = new Map<string, { element: string; owned: boolean }>();
  const weaponFilters = new Map<string, { type: string; owned: boolean }>();

  function scrollEl(): HTMLElement | null {
    return (
      contentEl?.querySelector<HTMLElement>(".lm-scroll") ??
      contentEl?.querySelector<HTMLElement>(".lm-modscroll") ??
      null
    );
  }

  function currentScroll(): number {
    return scrollEl()?.scrollTop ?? 0;
  }

  function applyScroll(top: number) {
    const sc = scrollEl();
    if (sc) sc.scrollTop = top;
  }

  function saveScroll() {
    scrollMem.set(viewKey(view), currentScroll());
  }

  async function restoreScroll() {
    await tick();
    applyScroll(scrollMem.get(viewKey(view)) ?? 0);
  }

  // ── 会话内前进/后退历史：只存视图标识、搜索词、滚动与触发控件标识 ──
  type Panel = "settings" | "diagnostics" | null;
  interface Snapshot {
    view: View;
    query: string;
    scroll: number;
    focusId: string | null;
    panel: Panel;
  }

  let backStack = $state<Snapshot[]>([]);
  let forwardStack = $state<Snapshot[]>([]);
  let navigationVersion = 0;

  function activeNavId(): string | null {
    const el = document.activeElement as HTMLElement | null;
    return el?.closest("[data-nav-id]")?.getAttribute("data-nav-id") ?? null;
  }

  function snapshot(): Snapshot {
    const panel: Panel = showSettings ? "settings" : showDiagnostics ? "diagnostics" : null;
    return {
      view,
      query,
      scroll: panel ? (scrollMem.get(viewKey(view)) ?? 0) : currentScroll(),
      focusId: activeNavId(),
      panel,
    };
  }

  function pushSnapshot() {
    backStack.push(snapshot());
    forwardStack = [];
  }

  async function applySnapshot(s: Snapshot) {
    const navigation = ++navigationVersion;
    const returning = !s.panel && !showSettings && !showDiagnostics &&
      ((view.kind === "character" && s.focusId === "char:" + view.name) ||
        (view.kind === "weapon" && s.focusId === "weapon:" + view.name))
      ? preparePortraitReturn() : undefined;
    showSettings = s.panel === "settings";
    showDiagnostics = s.panel === "diagnostics";
    scrollMem.set(viewKey(s.view), s.scroll);
    view = s.view;
    viewMods = [];
    query = s.query;
    await refresh();
    await tick();
    if (navigation !== navigationVersion) return;
    applyScroll(s.scroll);
    if (s.focusId) {
      const trigger = document.querySelector<HTMLElement>(`[data-nav-id="${CSS.escape(s.focusId)}"]`);
      trigger?.focus({ preventScroll: true });
      if (trigger) returning?.(trigger);
    }
  }

  async function travel(back: boolean) {
    const from = back ? backStack : forwardStack;
    const to = back ? forwardStack : backStack;
    if (!from.length) return;
    const current = snapshot();
    scrollMem.set(viewKey(current.view), current.scroll);
    to.push(current);
    const next = from.pop();
    if (!next) return;
    await applySnapshot(next);
  }

  let refreshSeq = 0;
  let loadedViewKey = $state<string | null>(null);
  const waitingForCollection = $derived(
    view.kind !== "character" && view.kind !== "weapon" && loadedViewKey !== viewKey(view),
  );

  async function refresh() {
    const seq = ++refreshSeq;
    const target = view;
    const key = viewKey(target);
    const isCurrent = () => seq === refreshSeq && key === viewKey(view);
    // 同一视图的后台刷新保留现有内容。切换视图时隐藏上一页的条目和操作。
    if (loadedViewKey !== key) loadedViewKey = null;
    error = "";
    try {
      const themeAtRequest = themeRevision;
      const cfg = await api.getConfig();
      if (!isCurrent()) return;
      config = themeAtRequest !== themeRevision && config
        ? { ...cfg, theme: config.theme, appearance: config.appearance }
        : cfg;
      displayTheme(config);
      const statusVersion = gameStatusVersion;
      const gameStatus = await api.getGameStatus().catch(() => null);
      if (!isCurrent()) return;
      if (gameStatus && statusVersion === gameStatusVersion) gameRunning = gameStatus.running;

      const cats = await api.listCategories();
      if (!isCurrent()) return;
      categories = cats;

      const homeChars = await api.getCharacters(null);
      if (!isCurrent()) return;
      homeCharacters = homeChars;

      const targetCat = target.kind === "type" ? cats.find((c) => c.id === target.id) : undefined;
      const targetIsWeaponGrid = targetCat?.kind === "weapon";
      const targetIsCharGrid = targetCat?.kind === "lightcone" || targetCat?.kind === "portrait";

      let nextWeapons: WeaponSummary[] = [];
      if (cfg.active_game === "genshin") {
        const weaponCatId =
          target.kind === "type" && targetIsWeaponGrid
            ? target.id
            : target.kind === "weapon"
              ? (target.categoryId ?? cats.find((c) => c.kind === "weapon")?.id ?? null)
              : null;
        nextWeapons = await api.getWeapons(weaponCatId);
        if (!isCurrent()) return;
      }
      weapons = nextWeapons;

      let curChars: CharacterSummary[];
      if (targetIsWeaponGrid) {
        curChars = homeChars;
      } else {
        const catId =
          target.kind === "type"
            ? target.id
            : target.kind === "character"
              ? (target.categoryId ?? null)
              : null;
        curChars = catId == null ? homeChars : await api.getCharacters(catId);
        if (!isCurrent()) return;
      }
      characters = curChars;

      if (target.kind === "type" && !targetIsCharGrid && !targetIsWeaponGrid) {
        const mods = await api.listCategoryMods(target.id);
        if (isCurrent()) viewMods = mods;
      }
      if (isCurrent()) loadedViewKey = key;
    } catch (e) {
      if (isCurrent()) error = String(e);
    }
  }

  // 详情内的操作已刷新本地列表，只需使搜索与预设快照失效并重读汇总。
  function refreshSummaries() {
    indexRevision++;
    return refresh();
  }

  function refreshLibrary() {
    libraryRevision++;
    return refreshSummaries();
  }

  const viewSearchMemory = new Map<string, string>();

  function resetModFilters() {
    conditions = emptyConditions();
    enabledFilter = "all";
  }

  const filterScope = $derived([libraryIdentity, viewKey(view)].join("|"));
  $effect(() => {
    void filterScope;
    resetModFilters();
  });

  $effect(() => {
    // 持续记录当前视图的搜索词
    viewSearchMemory.set(viewKey(view), query);
  });

  async function navigate(v: View, initialQuery?: string) {
    const navigation = ++navigationVersion;
    pushSnapshot();
    if (!showSettings && !showDiagnostics) saveScroll();
    showSettings = false;
    showDiagnostics = false;
    viewSearchMemory.set(viewKey(view), query);
    view = v;
    viewMods = [];
    if (initialQuery !== undefined) {
      resetModFilters();
      viewSearchMemory.set(viewKey(v), initialQuery);
    }
    query = viewSearchMemory.get(viewKey(v)) ?? "";
    await refresh();
    await tick();
    // 详情页自己加载 Mod，在条目挂载后恢复位置。父页先完成时列表可能仍为空。
    if (navigation === navigationVersion && v.kind !== "character" && v.kind !== "weapon") {
      applyScroll(scrollMem.get(viewKey(v)) ?? 0);
    }
  }

  function resetGameScopedState() {
    resetImports();
    clearCharacterImageCache();
    pendingFavorites = new SvelteSet<string>();
    refreshSeq++;
    loadedViewKey = null;
    backStack = [];
    forwardStack = [];
    view = { kind: "home" };
    viewMods = [];
    weapons = [];
    characters = [];
    homeCharacters = [];
    categories = [];
    query = "";
    scrollMem.clear();
    gridFilters.clear();
    weaponFilters.clear();
    viewSearchMemory.clear();
    requestedIndexRevision = -1;
    modIndex = [];
    modIndexSeq++;
    modIndexLoading = false;
    modIndexError = "";
    searchOpen = false;
    contextMenu = null;
  }

  async function onBackFromCharacter() {
    if (backStack.length) {
      await travel(true);
      return;
    }
    const v = view;
    if ((v.kind === "character" || v.kind === "weapon") && v.categoryId != null) {
      await navigate({ kind: "type", id: v.categoryId, name: v.categoryName ?? "分类" });
    } else {
      await navigate({ kind: "home" });
    }
  }

  function onSelectCharacter(v: View, c: CharacterSummary) {
    if (v.kind === "type") {
      navigate({ kind: "character", name: c.internal_name, display: c.display_name, categoryId: v.id, categoryName: v.name });
    } else {
      navigate({ kind: "character", name: c.internal_name, display: c.display_name });
    }
  }

  function onSelectWeapon(v: View, w: WeaponSummary) {
    if (v.kind === "type") {
      navigate({ kind: "weapon", name: w.internal_name, display: w.display_name, categoryId: v.id, categoryName: v.name });
    } else {
      const cat = categories.find((c) => c.kind === "weapon");
      navigate({
        kind: "weapon",
        name: w.internal_name,
        display: w.display_name,
        categoryId: cat?.id ?? null,
        categoryName: cat?.name,
      });
    }
  }

  function openSettings(tab?: string) {
    if (!showSettings) pushSnapshot();
    saveScroll();
    showDiagnostics = false;
    showSettings = true;
    settingsTabRequest = { id: tab ?? "游戏配置", seq: ++tabSeq };
  }

  async function closeSettings() {
    if (backStack.length) {
      await travel(true);
      return;
    }
    showSettings = false;
    await refresh();
    await restoreScroll();
  }

  function openDiagnostics(section?: "environment" | "deployment") {
    if (resourceOnly) { openSettings("Mod 与存储"); return; }
    if (!showDiagnostics) pushSnapshot();
    saveScroll();
    showSettings = false;
    showDiagnostics = true;
    diagnosticsInitialSection = section;
  }

  async function closeDiagnostics() {
    if (backStack.length) {
      await travel(true);
      return;
    }
    showDiagnostics = false;
    await refresh();
    await restoreScroll();
  }

  function catLabelOf(m: ModDto): string {
    if (m.category_id == null) return charCatName;
    return categories.find((c) => c.id === m.category_id)?.name ?? "其他";
  }

  /** 当前视图的安装目标：某角色详情 → 该角色名；实体分类视图 → 该分类 kind；home → null（弹窗选）。 */
  let installTarget = $derived.by((): string | null => {
    const v = view;
    if (v.kind === "character") return v.name;
    if (v.kind === "weapon") return v.name === "others" ? "weapon" : v.name;
    if (v.kind === "type") {
      const c = categories.find((x) => x.id === v.id);
      return c?.kind ?? null;
    }
    return null;
  });

  async function toggleViewMod(m: ModDto, next: boolean) {
    if (resourceOnly) return;
    if (isExternalOffline(m)) {
      toastError("外部源离线，无法启用或禁用此 Mod");
      return;
    }
    try {
      await api.setModEnabled(m.id, next);
      m.enabled = next;
      indexRevision++;
    } catch (e) {
      toastError(String(e));
    }
  }

  async function renameViewMod(m: ModDto, name: string): Promise<boolean> {
    if (gameRunning) {
      toastError("游戏运行中，退出后可重命名 Mod");
      return false;
    }
    try {
      await api.renameMod(m.id, name);
      m.name = name;
      indexRevision++;
      return true;
    } catch (e) {
      toastError(String(e));
      return false;
    }
  }

  let viewRenameTarget = $state<ModDto | null>(null);
  let viewRenameOpen = $state(false);
  let viewRenameKey = $state(0);
  let viewUninstallTarget = $state<ModDto | null>(null);
  let viewUninstallOpen = $state(false);

  function requestViewRename(mod: ModDto) {
    if (gameRunning) {
      toastError("游戏运行中，退出后可重命名 Mod");
      return;
    }
    viewRenameTarget = mod;
    viewRenameKey += 1;
    viewRenameOpen = true;
  }

  async function handleViewRenameConfirm(data: FormData) {
    const target = viewRenameTarget;
    const name = String(data.get("name") ?? "").trim();
    if (!target || !name || name === target.name) return;
    const ok = await renameViewMod(target, name);
    if (ok) viewRenameTarget = null;
  }

  function requestViewUninstall(mod: ModDto) {
    if (gameRunning) {
      toastError(
        mod.storage_kind === "external"
          ? "游戏运行中，退出后可断开外部连接"
          : "游戏运行中，退出后可卸载 Mod",
      );
      return;
    }
    viewUninstallTarget = mod;
    viewUninstallOpen = true;
  }

  async function uninstallViewMod(m: ModDto) {
    if (gameRunning) {
      toastError(
        m.storage_kind === "external"
          ? "游戏运行中，退出后可断开外部连接"
          : "游戏运行中，退出后可卸载 Mod",
      );
      return;
    }
    try {
      await api.uninstallMod(m.id, m.target);
      await refreshSummaries();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function openViewMod(m: ModDto) {
    if (isExternalOffline(m)) {
      toastError("外部 Mod 源目录当前不可访问");
      return;
    }
    try {
      await api.openModFolder(m.id);
    } catch (e) {
      toastError(String(e));
    }
  }

  async function moveViewMod(m: ModDto, categoryId: number | null) {
    try {
      await api.setModCategory(m.id, categoryId);
      await refreshSummaries();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function setWorkMode(mode: "play" | "dev") {
    if (gameRunning) {
      toastError("游戏运行中，退出后可切换工作模式");
      return;
    }
    if ((config?.work_mode ?? "play") === mode) return;
    try {
      config = await api.setWorkMode(mode);
      toast(mode === "dev" ? "已切换为抓取模式" : "已切换为游玩模式");
    } catch (e) {
      toastError("切换模式失败：" + e);
    }
  }

  async function toggleWorkMode() {
    if (gameRunning) {
      toastError("游戏运行中，退出后可切换工作模式");
      return;
    }
    await setWorkMode((config?.work_mode ?? "play") === "play" ? "dev" : "play");
  }

  async function launchGame() {
    if (launchBusy) return;
    launchBusy = true;
    launchStage = "准备启动";
    try {
      const res = await api.launchGame();
      const modeLabel = config?.work_mode === "dev" ? "抓取模式" : "游玩模式";
      toast(`${res.message} (${modeLabel})`);
    } catch (e) {
      toastError(String(e));
      if (String(e).includes("未配置")) openSettings("游戏配置");
    } finally {
      launchBusy = false;
      launchStage = "";
    }
  }

  async function launchGameNative() {
    try {
      const res = await api.launchGameNative();
      toast(res.message);
    } catch (e) {
      toastError(String(e));
      if (String(e).includes("未配置")) openSettings("游戏配置");
    }
  }

  async function launchOfficialLauncher() {
    try {
      const res = await api.launchOfficialLauncher();
      toast(res.message);
    } catch (e) {
      toastError(String(e));
    }
  }

  async function refreshGame() {
    try {
      await api.triggerRefreshGame();
      toast("已发送 F10 游戏刷新信号");
    } catch (e) {
      toastError(String(e));
    }
  }

  // ── 导入：压缩包 / 文件夹 / 外部目录 ──
  let importAnchor = $state<HTMLElement | null>(null);
  let importOpen = $state(false);
  let newCategoryOpen = $state(false);
  let externalDir = $state<string | null>(null);
  let externalTargetOpen = $state(false);

  function requireTauri(): boolean {
    if (isTauri()) return true;
    toastError("浏览器预览不支持原生文件选择，请在桌面版操作");
    return false;
  }

  const importLockedMessage = "游戏运行中，退出后可导入 Mod";

  function canImport(): boolean {
    if (!gameRunning && !importProgress.active) return true;
    toastError(gameRunning ? importLockedMessage : "请等待当前批次完成");
    return false;
  }

  let batch = $state.raw<ImportBatch | null>(null);
  let previousIdentity: string | undefined;
  $effect(() => {
    if (previousIdentity && libraryIdentity !== previousIdentity) resetImports();
    previousIdentity = libraryIdentity;
  });

  function closeBatch() {
    batch?.dispose();
    batch = null;
    dragHover = false;
  }

  function resetImports() {
    closeBatch();
    importProgress.stop = true;
    installJobs.splice(0);
  }

  function openBatch(paths: string[], target: string | null) {
    if (!config?.library_root || !canImport()) return;
    if (!batch) {
      notifyPopoverOpened();
      batch = new ImportBatch({ game: activeGame, library_root: config.library_root }, target);
    }
    batch.append(paths);
  }

  function routeImport(paths: string[], target: string | null) {
    if (!paths.length || !canImport()) return;
    if (batch || paths.length > 1 || !target) openBatch(paths, target);
    else installSingle(paths[0], target, refreshLibrary);
  }

  function confirmBatch(entries: ReviewedInstall[]) {
    if (!batch || !entries.length || !canImport()) return;
    const identity = libraryIdentity;
    const context = batch.context;
    closeBatch();
    void installReviewed(entries, context, () => identity === libraryIdentity, refreshLibrary);
  }

  async function selectSources(directory: boolean) {
    if (!canImport() || !requireTauri()) return;
    const target = installTarget;
    const origin = batch;
    const identity = libraryIdentity;
    try {
      const selected = await open({
        multiple: true, directory,
        title: directory ? "选择 Mod 文件夹" : "选择 Mod 压缩包",
        filters: directory ? undefined : [{ name: "Mod 压缩包", extensions: ["zip", "7z", "rar"] }],
      });
      if (!selected || identity !== libraryIdentity || origin !== batch) return;
      routeImport(Array.isArray(selected) ? selected : [selected], target);
    } catch (e) {
      if (batch) batch.notice = String(e);
      else toastError(String(e));
    }
  }

  async function connectExternalDir() {
    if (!canImport() || !requireTauri()) return;
    const target = installTarget;
    try {
      const selected = await open({ multiple: false, directory: true, title: "选择外部 Mod 目录" });
      if (!selected || Array.isArray(selected) || !canImport()) return;
      if (target) {
        await connectExternal(selected, target);
      } else {
        externalDir = selected;
        externalTargetOpen = true;
      }
    } catch (e) {
      toastError(String(e));
    }
  }

  async function connectExternal(path: string, target: string | null) {
    if (!canImport()) return;
    try {
      const res = await api.connectExternalMod(path, target);
      if (res.status === "needs_password") {
        toastError("外部目录需要密码，暂不支持");
        return;
      }
      toast(`已连接外部目录：${res.character}`);
      await refreshLibrary();
    } catch (e) {
      toastError(String(e));
    }
  }

  function openImportMenu(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    if (importOpen && importAnchor === el) {
      importOpen = false;
      el.setAttribute("aria-expanded", "false");
      return;
    }
    importAnchor?.setAttribute("aria-expanded", "false");
    importAnchor = el;
    importOpen = true;
    el.setAttribute("aria-expanded", "true");
  }

  const requestImport: ImportAction = (kind) => {
    if (kind === "batch") {
      if (requireTauri()) openBatch([], installTarget);
    } else void selectSources(kind === "folder");
  };

  const importMenu = $derived.by((): MenuOption[] => {
    const locked = gameRunning ? "游戏运行中，退出后可操作" : importProgress.active ? "请等待当前批次完成" : "";
    return [
      ...managedImportOptions(gameRunning, requestImport),
      { id: "external", label: "连接外部目录", disabled: !!locked, reason: locked, action: connectExternalDir },
      { id: "import-divider", label: "", divider: true },
      { id: "online", label: "在线资源", action: () => management.open("online") },
    ];
  });

  async function handleCreateCategory(data: FormData) {
    const name = String(data.get("name") ?? "").trim();
    if (!name) return;
    try {
      await api.createCategory(name);
      await refresh();
      toast(`已新建分类「${name}」`);
    } catch (e) {
      toastError(String(e));
    }
  }

  let categoryTarget = $state<CategoryDto | null>(null);
  let renameCategoryOpen = $state(false);
  let deleteCategoryOpen = $state(false);

  function handleCategoryContextMenu(c: CategoryDto, x: number, y: number) {
    contextMenu = {
      x,
      y,
      items: buildCategoryMenuItems({
        category: c,
        categories,
        locked: gameRunning,
        onRename: () => {
          categoryTarget = c;
          renameCategoryOpen = true;
        },
        onMove: (delta) => void moveCategoryOrder(c, delta),
        onDelete: () => {
          categoryTarget = c;
          deleteCategoryOpen = true;
        },
      }),
    };
  }

  async function moveCategoryOrder(c: CategoryDto, delta: -1 | 1) {
    try {
      await api.moveCategory(c.id, delta);
      await refresh();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function handleRenameCategory(data: FormData) {
    const target = categoryTarget;
    const name = String(data.get("name") ?? "").trim();
    if (!target || !name || name === target.name) return;
    try {
      await api.renameCategory(target.id, name);
      view = renameCategoryInView(view, target.id, name);
      backStack = backStack.map((s) => ({ ...s, view: renameCategoryInView(s.view, target.id, name) }));
      forwardStack = forwardStack.map((s) => ({ ...s, view: renameCategoryInView(s.view, target.id, name) }));
      await refresh();
      toast("已重命名为「" + name + "」");
    } catch (e) {
      toastError(String(e));
    }
  }

  async function handleDeleteCategory() {
    const target = categoryTarget;
    if (!target) return;
    try {
      await api.deleteCategory(target.id);
      const affected = viewUsesCategory(view, target.id);
      view = dropCategoryFromView(view, target.id);
      backStack = backStack.map((s) => ({ ...s, view: dropCategoryFromView(s.view, target.id) }));
      forwardStack = forwardStack.map((s) => ({ ...s, view: dropCategoryFromView(s.view, target.id) }));
      if (affected) {
        viewMods = [];
        query = viewSearchMemory.get(viewKey(view)) ?? "";
      }
      await refresh();
      toast("已删除分类「" + target.name + "」，其中的 Mod 已回到角色库");
    } catch (e) {
      toastError(String(e));
    } finally {
      categoryTarget = null;
    }
  }

  function displayTheme({ theme, appearance }: ThemePreferences) {
    applyTheme(theme, appearance);
    rememberTheme(theme, appearance);
  }

  function pickTheme(next: ThemeChoice) {
    if (config?.theme !== next) return saveTheme(() => api.setTheme(next));
  }

  function pickAppearance(next: Appearance) {
    if (resolveAppearance(config?.appearance) !== next) return saveTheme(() => api.setAppearance(next));
  }

  async function saveTheme(save: () => Promise<ConfigDto>) {
    if (themePending) return;
    themePending = true;
    try {
      const saved = await save();
      themeRevision++;
      // 原位更新这两个字段，保留并发刷新得到的游戏配置，避免触发小窗重读 Mod 索引。
      const prefs: ThemePreferences = { theme: saved.theme, appearance: saved.appearance };
      if (config) Object.assign(config, prefs);
      else config = saved;
      if (isTauri()) void emit("quick-theme-changed", prefs).catch(console.error);
      await changeAppearance(() => displayTheme(prefs));
    } catch (e) {
      toastError(String(e));
    } finally {
      themePending = false;
    }
  }

  function toggleTheme() {
    return pickTheme(resolvedTheme === "dark" ? "light" : "dark");
  }

  let contextMenu = $state<{ x: number; y: number; items: MenuItem[] } | null>(null);

  async function handleRescanLibrary() {
    try {
      const res = await api.rescanLibrary();
      toast(`全库已对齐：+${res.added} / -${res.removed}`);
      await refreshLibrary();
    } catch (e) {
      toastError(String(e));
    }
  }

  async function toggleFavorite(c: CharacterSummary) {
    const requests = pendingFavorites;
    const name = c.internal_name;
    if (requests.has(name)) return;
    requests.add(name);
    try {
      const next = await api.toggleFavoriteCharacter(name);
      if (requests !== pendingFavorites) return;
      const update = (item: CharacterSummary) => item.internal_name === name
        ? { ...item, is_favorite: next }
        : item;
      homeCharacters = homeCharacters.map(update);
      characters = characters.map(update);
      toast(next ? `已收藏 ${c.display_name}` : `已取消收藏 ${c.display_name}`);
      await refresh();
    } catch (err) {
      if (requests === pendingFavorites) toastError(String(err));
    } finally {
      requests.delete(name);
    }
  }

  function handleCharacterContextMenu(e: MouseEvent, c: CharacterSummary) {
    contextMenu = {
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          id: "toggle-fav",
          label: c.is_favorite ? "取消收藏" : "收藏（置顶）",
          icon: c.is_favorite ? "unfav" : "fav",
          action: () => toggleFavorite(c),
        },
        { id: "d0", label: "", divider: true },
        {
          id: "open-detail",
          label: `进入 ${c.display_name}`,
          icon: "detail",
          action: () => onSelectCharacter(view, c),
        },
        ...(resourceOnly ? [] : [
        {
          id: "enable-all",
          label: `全开 ${c.display_name} Mod`,
          icon: "enable",
          action: async () => {
            try {
              const list = await api.listMods(c.internal_name);
              let count = 0;
              for (const m of list) {
                if (!m.enabled) {
                  await api.setModEnabled(m.id, true);
                  count++;
                }
              }
              toast(`已为 ${c.display_name} 启用 ${count} 个 Mod`);
            } catch (err) {
              toastError(String(err));
            } finally {
              await refreshSummaries();
            }
          },
        },
        {
          id: "disable-all",
          label: `全关 ${c.display_name} Mod`,
          icon: "disable",
          action: async () => {
            try {
              const list = await api.listMods(c.internal_name);
              let count = 0;
              for (const m of list) {
                if (m.enabled) {
                  await api.setModEnabled(m.id, false);
                  count++;
                }
              }
              toast(`已为 ${c.display_name} 禁用 ${count} 个 Mod`);
            } catch (err) {
              toastError(String(err));
            } finally {
              await refreshSummaries();
            }
          },
        },
        ] satisfies MenuItem[]),
        { id: "d1", label: "", divider: true },
        {
          id: "open-folder",
          label: "在资源管理器中打开角色目录",
          icon: "open",
          action: async () => {
            if (config?.library_root) {
              const p = `${config.library_root}\\mods\\${c.internal_name}`;
              await api.openPathInExplorer(p);
            }
          },
        },
      ],
    };
  }

  function handleViewModContextMenu(e: MouseEvent, mod: ModDto) {
    const offline = isExternalOffline(mod);
    const categoryItems: MenuItem[] = [
      ...(mod.category_id !== null
        ? [
            {
              id: "cat-char",
              label: "角色 (默认)",
              action: () => moveViewMod(mod, null),
            },
          ]
        : []),
      ...categories
        .filter((c) => c.id !== mod.category_id)
        .map((c) => ({
          id: `cat-${c.id}`,
          label: c.name,
          action: () => moveViewMod(mod, c.id),
        })),
    ];
    const renameLockedReason = "游戏运行中，暂不支持重命名 Mod";
    const uninstallLockedReason =
      mod.storage_kind === "external"
        ? "游戏运行中，暂不支持断开外部连接"
        : "游戏运行中，暂不支持卸载 Mod";

    contextMenu = {
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(resourceOnly ? [] : [{
          id: "toggle",
          label: mod.enabled ? "禁用此 Mod" : "启用此 Mod",
          icon: mod.enabled ? "disable" : "enable",
          shortcut: "Space",
          disabled: offline,
          reason: offline ? "外部源离线" : undefined,
          action: () => toggleViewMod(mod, !mod.enabled),
        }] satisfies MenuItem[]),
        {
          id: "open",
          label: "在资源管理器中定位",
          icon: "open",
          disabled: offline,
          reason: offline ? "外部源目录当前不可访问" : undefined,
          action: () => openViewMod(mod),
        },
        {
          id: "edit-tags",
          label: "编辑标签…",
          icon: "tag",
          action: () => tagStore.openEdit([mod]),
        },
        management.createMenu([mod.id]),
        {
          id: "move",
          label: "移动到分类…",
          icon: "category",
          disabled: categoryItems.length === 0,
          reason: categoryItems.length === 0 ? "当前没有其他分类可移动" : undefined,
          children: categoryItems,
        },
        {
          id: "rename",
          label: "重命名…",
          icon: "rename",
          disabled: gameRunning,
          reason: gameRunning ? renameLockedReason : undefined,
          action: () => requestViewRename(mod),
        },
        { id: "d1", label: "", divider: true },
        {
          id: "uninstall",
          label: mod.storage_kind === "external" ? "断开外部连接" : "卸载此 Mod",
          icon: "uninstall",
          danger: true,
          shortcut: "Del",
          disabled: gameRunning,
          reason: gameRunning ? uninstallLockedReason : undefined,
          action: () => requestViewUninstall(mod),
        },
      ],
    };
  }

  async function loadModIndex() {
    const seq = ++modIndexSeq;
    const revision = indexRevision;
    requestedIndexRevision = revision;
    modIndex = [];
    modIndexLoading = true;
    modIndexError = "";
    try {
      const list = await api.listModIndex();
      if (seq !== modIndexSeq || revision !== indexRevision) return;
      modIndex = Array.isArray(list) ? list : [];
    } catch (e) {
      if (seq !== modIndexSeq || revision !== indexRevision) return;
      requestedIndexRevision = -1;
      modIndexError = String(e) || "Mod 索引不可用";
    } finally {
      if (seq === modIndexSeq) modIndexLoading = false;
    }
  }

  function openSearch() {
    // 键盘打开搜索不会产生 pointerdown，先收起仍在捕获方向键的菜单。
    notifyPopoverOpened();
    searchOpen = true;
  }

  $effect(() => {
    // 只响应打开和仓库版本变化，不能由 loading 的结束触发下一次请求。
    if (searchOpen && requestedIndexRevision !== indexRevision) void loadModIndex();
  });

  function handleKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "k") {
      if (document.querySelector("dialog[open]:not(.lm-cmdk)")) return;
      e.preventDefault();
      if (searchOpen) searchOpen = false;
      else openSearch();
      return;
    }
    if (document.querySelector("dialog[open]")) return;
    if (!resourceOnly && e.key === "F10") {
      e.preventDefault();
      refreshGame();
      return;
    }
    if (mod && key === "f") {
      e.preventDefault();
      const input = document.querySelector<HTMLInputElement>('.lm-bar input[type="search"]');
      if (input) {
        notifyPopoverOpened();
        input.focus();
        input.select();
      }
      return;
    }
    // 输入框/可编辑区域内的按键交给控件自行处理，避免 F5 重扫、Alt+方向导航或 Esc 退出当前视图
    const target = e.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, select, [contenteditable='true']")) {
      return;
    }
    if (e.key === "F5") {
      e.preventDefault();
      handleRescanLibrary();
      return;
    }
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      void travel(e.key === "ArrowLeft");
      return;
    }
    if (e.key === "Escape") {
      if (dispatchEscape()) {
        e.preventDefault();
        return;
      }
      // 原生对话框自行处理 Esc，避免同时退出一层
      if (document.querySelector("dialog[open]")) return;
      if (contextMenu) {
        contextMenu = null;
        return;
      }
      if (query && !showSettings && !showDiagnostics) {
        query = "";
        return;
      }
      if (showSettings) {
        void closeSettings();
        return;
      }
      if (showDiagnostics) {
        void closeDiagnostics();
        return;
      }
      if (view.kind === "character" || view.kind === "weapon") {
        void onBackFromCharacter();
        return;
      }
    }
  }

  onMount(() => {
    window.addEventListener("keydown", handleKeydown);
    void refresh();

    // 主题由 applyTheme 写到 html[data-theme]，这里只跟随解析结果
    const syncTheme = () => {
      const t = document.documentElement.dataset.theme;
      resolvedTheme = t === "light" ? "light" : "dark";
    };
    syncTheme();
    const themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    if (!isTauri()) {
      return () => {
        window.removeEventListener("keydown", handleKeydown);
        themeObserver.disconnect();
      };
    }

    let cancelled = false;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) => {
      getCurrentWebviewWindow()
        .onDragDropEvent((event) => {
          if (cancelled) return;
          const t = event.payload.type;
          if (t === "enter" || t === "over") dragHover = !gameRunning && !importProgress.active && (!!batch || !document.querySelector("dialog[open]"));
          else if (t === "leave") dragHover = false;
          else if (t === "drop") {
            dragHover = false;
            if (!batch && document.querySelector("dialog[open]")) return;
            routeImport(event.payload.paths, installTarget);
          }
        })
        .then((u) => {
          if (cancelled) u();
          else unlisten = u;
        })
        .catch((e) => {
          console.error("[file-drop] native listener registration failed", e);
          toastError("系统拖放不可用，请使用「导入 Mod」按钮选择 Mod 压缩包");
        });
    });
    let unlistenChanged: (() => void) | undefined;
    let unlistenToast: (() => void) | undefined;
    let unlistenAssetsUpdated: (() => void) | undefined;
    let unlistenGameSwitched: (() => void) | undefined;
    let unlistenGameStatus: (() => void) | undefined;
    let unlistenLaunchProgress: (() => void) | undefined;
    listen<{ added: number; removed: number }>("library-changed", (e) => {
      if (cancelled) return;
      const { added, removed } = e.payload;
      if (added > 0 || removed > 0) toast(`检测到仓库变动：+${added} / -${removed}`);
      void refreshLibrary();
    })
      .then((u) => {
        if (cancelled) u();
        else unlistenChanged = u;
      })
      .catch(() => {});
    listen<string>("liquimod-toast", (e) => {
      if (cancelled) return;
      if (/失败|损坏|无法|不能|不支持|未配置/.test(e.payload)) toastError(e.payload);
      else toast(e.payload);
    })
      .then((u) => {
        if (cancelled) u();
        else unlistenToast = u;
      })
      .catch(() => {});
    listen<string>("launch-progress", (e) => {
      if (cancelled) return;
      launchStage = e.payload;
    })
      .then((u) => {
        if (cancelled) u();
        else unlistenLaunchProgress = u;
      })
      .catch(() => {});
    listen<import("$lib/api").GameStatusDto>("game-status-changed", (e) => {
      if (cancelled) return;
      gameStatusVersion++;
      gameRunning = e.payload.running;
      if (gameRunning) {
        dragHover = false;
        importProgress.stop = true;
      }
    })
      .then((u) => {
        if (cancelled) u();
        else unlistenGameStatus = u;
      })
      .catch(() => {});
    listen<{ game: string }>("game-assets-updated", ({ payload }) => {
      if (cancelled || payload.game !== activeGame) return;
      clearCharacterImageCache();
      void refresh();
    })
      .then((u) => {
        if (cancelled) u();
        else unlistenAssetsUpdated = u;
      })
      .catch(() => {});
    listen<{ game: string; display_name: string; config: ConfigDto }>("game-switched", (e) => {
      if (cancelled) return;
      resetGameScopedState();
      if (e.payload?.config) config = e.payload.config;
      void refresh();
    })
      .then((u) => {
        if (cancelled) u();
        else unlistenGameSwitched = u;
      })
      .catch(() => {});
    return () => {
      window.removeEventListener("keydown", handleKeydown);
      themeObserver.disconnect();
      cancelled = true;
      resetImports();
      unlisten?.();
      unlistenChanged?.();
      unlistenToast?.();
      unlistenAssetsUpdated?.();
      unlistenGameSwitched?.();
      unlistenGameStatus?.();
      unlistenLaunchProgress?.();
    };
  });
</script>

<div class="lm-app" class:lm-compact={sidebarCollapsed} class:lm-maximized={windowMaximized}>
  <TitleBar
    bind:query
    searchVisible={!showSettings && !showDiagnostics}
    searchPlaceholder={searchPlaceholder}
    canBack={backStack.length > 0}
    canForward={forwardStack.length > 0}
    onback={() => void travel(true)}
    onforward={() => void travel(false)}
    onabout={() => openSettings("关于")}
    onsearch={openSearch}
    collapsed={sidebarCollapsed}
    ontogglesidebar={() => (sidebarCollapsed = !sidebarCollapsed)}
    theme={resolvedTheme}
    ontoggletheme={toggleTheme}
    {themePending}
    gameRunning={gameRunning && !resourceOnly}
    onreload={refreshGame}
    onquick={openQuick}
    onmaximizedchange={(maximized) => (windowMaximized = maximized)}
  />

  <Sidebar
    {view}
    {categories}
    {charCatName}
    {gameName}
    {favCount}
    {resourceOnly}
    onprofiles={() => openSettings("游戏配置")}
    collapsed={sidebarCollapsed}
    {showSettings}
    {showDiagnostics}
    {gameRunning}
    {launchBusy}
    {launchStage}
    workMode={config?.work_mode ?? "play"}
    onnavigate={(v) => void navigate(v)}
    onopensettings={() => openSettings()}
    onopendiagnostics={openDiagnostics}
    onmanage={() => management.open()}
    onnewcategory={() => (newCategoryOpen = true)}
    oncategorymenu={handleCategoryContextMenu}
    ontoggleworkmode={toggleWorkMode}
    onlaunch={launchGame}
    onlaunchnative={launchGameNative}
    onlaunchofficial={launchOfficialLauncher}
  />

  <main class="lm-main">
    {#if error && !waitingForCollection}
      <div class="lm-errorbar" role="alert">
        <span>{error}</span>
        <button type="button" class="lm-icon" aria-label="关闭错误提示" title="关闭" onclick={() => (error = "")}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    {/if}

    <!-- 正常工作区：隐藏保活，避免 DOM 销毁与返回滚动抖动；display:none 也不会被 Tab 聚焦 -->
    <div bind:this={contentEl} class="lm-workarea" class:hidden={showSettings || showDiagnostics}>
      {#if gameRunning}
        <div class="lm-notices">
          <InlineNotice
            tone="info"
            title="游戏运行中"
            detail={resourceOnly ? "请退出游戏后再导入、移除或迁移资源。" : "可启停 Mod，并使用顶部热重载（F10）；安装、卸载、预设、迁移等操作已锁定。"}
          />
        </div>
      {/if}
      {#snippet setupNotice()}
        {#if showSetupNotice}
          <div class="lm-notices">
            <InlineNotice
              tone="warn"
              title="尚未配置 3Dmigoto Mods 目录"
              detail="Mod 启停与部署暂不可用，请配置与数据仓库同卷的 NTFS/ReFS 目录。"
            >
              {#snippet actions()}
                <button type="button" class="lm-outline" onclick={() => openSettings("游戏配置")}>前往配置</button>
              {/snippet}
            </InlineNotice>
          </div>
        {/if}
      {/snippet}
      {#if waitingForCollection}
        <PageHeading title={view.kind === "favorites" ? "我的收藏" : charGridTitle} />
        {@render setupNotice()}
        <div class="lm-scroll lm-library">
          <CollectionStatus
            label={isWeaponGrid ? "武器图鉴" : isCharGrid ? "角色列表" : "分类内容"}
            layout={isWeaponGrid || isCharGrid ? (compactLibrary ? "compact" : "cards") : "gallery"}
            {error}
            onretry={refresh}
          />
        </div>
      {:else if isCharGrid}
        <CharacterGrid
          notice={setupNotice}
          {characters}
          bind:query
          bind:compact={compactLibrary}
          game={activeGame}
          bind:sort={charSort}
          warnMultipleEnabled={config?.warn_multiple_mods ?? true}
          viewId={viewKey(view)}
          filterMemory={gridFilters}
          favoritesOnly={view.kind === "favorites"}
          title={charGridTitle}
          emptyTitle={view.kind === "type" ? "此分类暂无 Mod" : undefined}
          emptyDescription={view.kind === "type" ? "导入 Mod 后会显示在这里。" : undefined}
          {gameRunning}
          onimport={openImportMenu}
          onapplied={refreshSummaries}
          onselect={(c) => onSelectCharacter(view, c)}
          onmenu={handleCharacterContextMenu}
          {pendingFavorites}
          ontogglefavorite={toggleFavorite}
          onbrowsehome={() => void navigate({ kind: "home" })}
        />
      {:else if view.kind === "character" && selectedCharacter}
        <CharacterDetail
          character={selectedCharacter}
          bind:conditions
          bind:enabledFilter
          onfavoritechange={() => indexRevision++}
          initialScrollTop={scrollMem.get(viewKey(view))}
          workspaceActive={!showSettings && !showDiagnostics}
          {categories}
          game={activeGame}
          categoryId={view.categoryId}
          categoryName={view.categoryName}
          modsDirConfigured={config?.mods_dir != null}
          warnMultipleEnabled={config?.warn_multiple_mods ?? true}
          {gameRunning}
          libraryRoot={config?.library_root}
          {libraryRevision}
          bind:query
          onback={() => void onBackFromCharacter()}
          onconfigured={refreshSummaries}
          onimport={openImportMenu}
          onimportaction={requestImport}
          onapplied={refreshSummaries}
        />
      {:else if view.kind === "weapon" && selectedWeapon && selectedWeaponAsCharacter}
        <CharacterDetail
          character={selectedWeaponAsCharacter}
          bind:conditions
          bind:enabledFilter
          onfavoritechange={() => indexRevision++}
          initialScrollTop={scrollMem.get(viewKey(view))}
          workspaceActive={!showSettings && !showDiagnostics}
          {categories}
          game={activeGame}
          assetKind="weapon"
          assetMeta={selectedWeaponMeta}
          categoryId={view.categoryId ?? weaponCategoryId}
          categoryName={view.categoryName ?? categories.find((c) => c.kind === "weapon")?.name}
          modsDirConfigured={config?.mods_dir != null}
          warnMultipleEnabled={config?.warn_multiple_mods ?? true}
          {gameRunning}
          libraryRoot={config?.library_root}
          {libraryRevision}
          bind:query
          onback={() => void onBackFromCharacter()}
          onconfigured={refreshSummaries}
          onimport={openImportMenu}
          onimportaction={requestImport}
          onapplied={refreshSummaries}
        />
      {:else if isWeaponGrid && view.kind === "type"}
        <WeaponGrid
          notice={setupNotice}
          {weapons}
          bind:query
          bind:compact={compactLibrary}
          bind:sort={weaponSort}
          warnMultipleEnabled={config?.warn_multiple_mods ?? true}
          viewId={viewKey(view)}
          filterMemory={weaponFilters}
          title={view.name}
          {gameRunning}
          onimport={openImportMenu}
          onapplied={refreshSummaries}
          onselect={(w) => onSelectWeapon(view, w)}
        />
      {:else if view.kind === "type"}
        <PageHeading title={view.name}>
          {#snippet meta()}
            <span>{viewMods.length} 个 Mod</span>
          {/snippet}
          {#snippet actions()}
            <button
              type="button"
              class="lm-primary"
              disabled={gameRunning}
              aria-haspopup="menu"
              aria-expanded={importOpen}
              title={gameRunning ? "导入 Mod · 游戏运行中，退出后可操作" : "导入 Mod"}
              onclick={openImportMenu}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
              导入 Mod
            </button>
          {/snippet}
        </PageHeading>
        {@render setupNotice()}
        <ModCardGrid
          mods={viewMods}
          bind:conditions
          {categories}
          {sort}
          bind:query
          bind:enabledFilter
          {catLabelOf}
          {gameRunning}
          ontoggle={toggleViewMod}
          onrename={renameViewMod}
          onuninstall={uninstallViewMod}
          onopen={openViewMod}
          onmove={moveViewMod}
          onmenu={handleViewModContextMenu}
        />
      {/if}
    </div>

    {#if showSettings}
      <Settings
        {config}
        onback={() => void closeSettings()}
        onchanged={refreshLibrary}
        onpicktheme={pickTheme}
        onpickappearance={pickAppearance}
        {themePending}
        ongamechanged={resetGameScopedState}
        openTab={settingsTabRequest}
        ondiagnose={openDiagnostics}
        onworkmode={(m) => void setWorkMode(m)}
        {gameRunning}
      />
    {:else if showDiagnostics}
      <DiagnosticsCenter
        {gameName}
        {gameRunning}
        initialSection={diagnosticsInitialSection}
        onback={() => void closeDiagnostics()}
        onchanged={refreshLibrary}
        onconfigure={(target) => openSettings(target === "storage" ? "Mod 与存储" : target === "runtime" ? "诊断与维护" : target === "components" ? "运行组件" : "游戏配置")}
      />
    {/if}
  </main>
</div>

{#if batch}
  <ImportReview
    {batch}
    characters={homeCharacters}
    {weapons}
    {categories}
    {gameRunning}
    {dragHover}
    {gameName}
    autoEnable={!!config?.auto_enable}
    revision={indexRevision}
    onadd={selectSources}
    onconfirm={confirmBatch}
    onclose={closeBatch}
  />
{:else if dragHover}
  <div class="lm-drop" role="status">
    <div><IconUpload />松开以导入 Mod</div>
  </div>
{/if}

<InstallOverlay
  jobs={installJobs}
  onreview={(job) => openBatch([job.path], job.character)}
  characters={homeCharacters}
  weapons={activeGame === "genshin" ? weapons : []}
  {categories}
  onInstalled={refreshLibrary}
  {gameRunning}
/>

<SearchOverlay
  bind:open={searchOpen}
  game={activeGame}
  characters={homeCharacters}
  weapons={activeGame === "genshin" ? weapons : []}
  categories={categories}
  mods={modIndex}
  actions={searchActions}
  loading={modIndexLoading}
  loadError={modIndexError}
  onretry={loadModIndex}
  onnavigate={(v, filter) => void navigate(v, filter)}
/>

{#if management.section && management.scope}
  <Management store={management} scope={management.scope} {gameRunning} {gameName} names={displayNames}
    onchanged={refreshLibrary} onlocate={locateMod}
    onpreview={(paths) => {
      if (!canImport()) return;
      management.section = null;
      openBatch(paths, null);
    }} />
{/if}

{#if tagStore.dialog}
  {#key tagStore.dialog}
    <TagDialog store={tagStore} request={tagStore.dialog} />
  {/key}
{/if}

{#if contextMenu}
  <ContextMenu
    x={contextMenu.x}
    y={contextMenu.y}
    items={contextMenu.items}
    onclose={() => (contextMenu = null)}
  />
{/if}

{#if importOpen}
  <MenuPopover
    anchor={importAnchor}
    options={importMenu}
    label="导入 Mod"
    onclose={() => {
      importOpen = false;
      importAnchor?.setAttribute("aria-expanded", "false");
      importAnchor?.focus({ preventScroll: true });
    }}
  />
{/if}

<Dialog bind:open={newCategoryOpen} title="新建分类" confirmLabel="保存" onconfirm={handleCreateCategory}>
  <label>
    分类名称
    <input class="lm-field" name="name" required pattern=".*\S.*" maxlength="20" aria-label="分类名称" />
  </label>
</Dialog>

<Dialog bind:open={renameCategoryOpen} title="重命名分类" confirmLabel="保存" onconfirm={handleRenameCategory}>
  {#if categoryTarget}
    {#key categoryTarget.id}
      <label>
        分类名称
        <input class="lm-field" name="name" required pattern=".*\S.*" maxlength="20" value={categoryTarget.name} aria-label="分类名称" />
      </label>
    {/key}
  {/if}
</Dialog>

<Dialog
  bind:open={deleteCategoryOpen}
  title={"删除分类「" + (categoryTarget?.name ?? "") + "」"}
  confirmLabel="删除"
  danger
  onconfirm={handleDeleteCategory}
>
  <p>分类内的 Mod 会回到角色库，Mod 文件不会被删除。</p>
</Dialog>

<Dialog bind:open={viewRenameOpen} title="重命名 Mod" confirmLabel="保存" onconfirm={handleViewRenameConfirm}>
  {#if viewRenameTarget}
    {#key viewRenameKey}
      <label>
        新名称
        <input
          class="lm-field"
          name="name"
          required
          pattern=".*\S.*"
          value={viewRenameTarget.name}
          aria-label="新 Mod 名称"
        />
      </label>
    {/key}
  {/if}
</Dialog>

<Dialog
  bind:open={viewUninstallOpen}
  title={viewUninstallTarget?.storage_kind === "external" ? "断开外部连接" : "卸载 Mod"}
  confirmLabel={viewUninstallTarget?.storage_kind === "external" ? "确认断开" : "确认卸载"}
  danger
  onconfirm={() => {
    const target = viewUninstallTarget;
    viewUninstallTarget = null;
    if (target) void uninstallViewMod(target);
  }}
>
  {#if viewUninstallTarget}
    <p>
      {viewUninstallTarget.storage_kind === "external"
        ? `确定要断开外部 Mod「${viewUninstallTarget.name}」吗？源文件不会被删除。`
        : `确定要卸载「${viewUninstallTarget.name}」吗？可在「仓库管理 → 回收站」恢复。`}
    </p>
  {/if}
</Dialog>

<Dialog
  bind:open={externalTargetOpen}
  title="连接外部目录"
  confirmLabel="连接"
  onconfirm={(data) => {
    const target = String(data.get("target") ?? "");
    if (externalDir) void connectExternal(externalDir, target || null);
    externalDir = null;
  }}
>
  <p>外部目录只建立索引，源文件保持原样。</p>
  <label>
    归属角色、武器或分类
    <SelectField name="target" aria-label="归属角色、武器或分类">
      {#each homeCharacters as c (c.internal_name)}
        <option value={c.internal_name}>{c.display_name}</option>
      {/each}
      {#if weapons.length > 0}
        <optgroup label="武器">
          {#each weapons.filter((w) => w.internal_name !== "others") as w (w.internal_name)}
            <option value={w.internal_name}>{w.display_name}</option>
          {/each}
        </optgroup>
      {/if}
      {#each categories as c (c.id)}
        <option value={c.kind ?? ""}>{c.name}</option>
      {/each}
    </SelectField>
  </label>
</Dialog>

<style>
  .lm-workarea {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  /* 未分层样式优先于 Tailwind 的 .hidden 工具类，这里显式隐藏保活工作区 */
  .lm-workarea.hidden {
    display: none;
  }

  .lm-errorbar {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin: 10px var(--lm-edge) 0;
    padding: 8px 8px 8px 12px;
    border: 1px solid color-mix(in srgb, var(--lm-bad) 40%, transparent);
    border-radius: 8px;
    color: var(--lm-bad);
    font-size: 13px;
    overflow-wrap: anywhere;
  }
</style>
