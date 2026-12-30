<script lang="ts">
  import { supportsRuntime, type GameId } from "$lib/games";
  import { onMount, tick, untrack } from "svelte";
  import { currentTags } from "$lib/tagStore.svelte";
  import { currentManagement } from "$lib/management/store.svelte";
  import { emptyConditions, type ModConditions } from "$lib/tags";
  import {
    api,
    isTauri,
    type AssetKind,
    type CategoryDto,
    type CharacterSummary,
    type ModDto,
  } from "$lib/api";
  import {
    filterMods,
    isExternalOffline,
    planModToggle,
    mergeVisibleOrder,
    sortMods,
    type EnabledFilter,
    type ModSort,
  } from "$lib/view";
  import PortraitImage from "$lib/components/PortraitImage.svelte";
  import ModRow from "$lib/components/ModRow.svelte";
  import ModGalleryCard from "$lib/components/ModGalleryCard.svelte";
  import ModDetailPane from "$lib/components/ModDetailPane.svelte";
  import ModFilterBar from "$lib/components/ModFilterBar.svelte";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import CollectionStatus from "$lib/components/CollectionStatus.svelte";
  import MenuPopover, { type MenuOption } from "$lib/components/MenuPopover.svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import InlineNotice from "$lib/components/InlineNotice.svelte";
  import PresetMenu from "$lib/components/PresetMenu.svelte";
  import { portraitVars } from "$lib/portraits";
  import { open } from "@tauri-apps/plugin-dialog";
  import { toast, toastError } from "$lib/toast.svelte";
  import { trackPointerDrag } from "$lib/pointerDrag";
  import { navigateGrid, rememberModFocus } from "$lib/gridNavigation";
  import { pushEscHandler } from "$lib/esc";
  import { managedImportOptions, type ImportAction } from "$lib/importReview";
  import ReassignCharacterModal from "$lib/components/ReassignCharacterModal.svelte";
  import BatchActionBar from "$lib/components/BatchActionBar.svelte";
  import {
    IconGrid,
    IconList,
  } from "$lib/components/icons";

  let {
    character,
    initialScrollTop,
    workspaceActive = true,
    categories,
    game = "hsr",
    assetKind = "character",
    assetMeta = undefined,
    categoryId = null,
    categoryName = undefined,
    modsDirConfigured,
    warnMultipleEnabled = true,
    gameRunning = false,
    query = $bindable(""),
    enabledFilter = $bindable("all"),
    conditions = $bindable(emptyConditions()),
    onfavoritechange,
    onback,
    onconfigured,
    libraryRoot = "",
    libraryRevision = 0,
    onimport,
    onimportaction,
    onapplied,
  }: {
    character: CharacterSummary;
    initialScrollTop?: number;
    /** 设置和诊断打开时，保活列表不参与窗口快捷键和 Esc 分发。 */
    workspaceActive?: boolean;
    categories: CategoryDto[];
    /** 当前游戏：影响立绘目录 */
    game?: GameId;
    /** 详情对象类型：角色或武器 */
    assetKind?: AssetKind;
    /** 武器类型/星级等补充说明 */
    assetMeta?: string;
    categoryId?: number | null;
    categoryName?: string;
    modsDirConfigured: boolean;
    warnMultipleEnabled?: boolean;
    gameRunning?: boolean;
    query?: string;
    enabledFilter?: EnabledFilter;
    conditions?: ModConditions;
    onfavoritechange?: () => void;
    onback: () => void;
    onconfigured: () => void;
    libraryRoot?: string;
    libraryRevision?: number;
    /** 打开导入菜单：菜单与导入队列由父级提供，锚点为触发按钮 */
    onimport?: (e: MouseEvent) => void;
    onimportaction?: ImportAction;
    /** 预设应用后刷新父级 */
    onapplied?: () => void;
  } = $props();

  function handlePresetApplied() {
    void refreshMods();
    onapplied?.();
  }

  function closeMenus() {
    sortMenuOpen = false;
    moreMenuOpen = false;
    importMenuOpen = false;
  }

  function openSortMenu(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    const next = !(sortMenuOpen && sortMenuAnchor === el);
    closeMenus();
    if (next) {
      sortMenuAnchor = el;
      sortMenuOpen = true;
    }
  }

  function openMoreMenu(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    const next = !(moreMenuOpen && moreMenuAnchor === el);
    closeMenus();
    if (next) {
      moreMenuAnchor = el;
      moreMenuOpen = true;
    }
  }

  function handleImportClick(e: MouseEvent) {
    if (gameRunning) return;
    if (onimport) {
      closeMenus();
      onimport(e);
      return;
    }
    const el = e.currentTarget as HTMLElement;
    const next = !(importMenuOpen && importMenuAnchor === el);
    closeMenus();
    if (next) {
      importMenuAnchor = el;
      importMenuOpen = true;
    }
  }

  const management = currentManagement();
  let importOptions = $derived<MenuOption[]>([
    ...managedImportOptions(gameRunning, onimportaction),
    {
      id: "import-link",
      label: "连接外部目录",
      disabled: gameRunning,
      reason: gameRunning ? "游戏运行期间暂不支持连接外部目录" : undefined,
      action: () => void handleConnectFolder(),
    },
    ...(management ? [
      { id: "import-divider", label: "", divider: true },
      { id: "import-online", label: "在线资源", action: () => management.open("online") },
    ] : []),
  ]);

  const resourceOnly = $derived(!supportsRuntime(game));
  function moreOptions(): MenuOption[] {
    const enable = planModToggle(shown, true, modsDirConfigured, pendingModIds);
    const disable = planModToggle(shown, false, modsDirConfigured, pendingModIds);
    return [
      ...importOptions,
      ...(resourceOnly ? [] : [
      { id: "more-d1", label: "", divider: true },
      {
        id: "all-enable",
        label: "全部启用",
        disabled: !!enable.reason,
        reason: enable.reason,
        detail: enable.reason ? undefined : enable.skipped,
        action: () => void toggleGroup(shown, true),
      },
      {
        id: "all-disable",
        label: "全部禁用",
        disabled: !!disable.reason,
        reason: disable.reason,
        action: () => void toggleGroup(shown, false),
      },
      ] satisfies MenuOption[]),
      { id: "more-d2", label: "", divider: true },
      {
        id: "detail-toggle",
        label: detailPaneOpen ? "收起详情" : "展开详情",
        disabled: !selectedMod,
        reason: "当前没有可查看的 Mod",
        action: () => {
          if (detailPaneOpen) void closeDetail();
          else detailPaneOpen = true;
        },
      },
    ];
  }

  function clearFilters() {
    query = "";
    enabledFilter = "all";
    conditions = emptyConditions();
    if (selectedMod) locateMod(selectedMod.id);
  }

  function handleEmptyImport(e: MouseEvent) {
    if (gameRunning) return;
    if (onimport) {
      onimport(e);
      return;
    }
    onimportaction?.("archive");
  }

  function getDefaultDetailWidth(): number {
    if (typeof window === "undefined") return 390;
    return Math.round(Math.min(390, Math.max(300, window.innerWidth * 0.28)));
  }

  function getInitialDetailWidth(): number {
    if (typeof window === "undefined") return 390;
    try {
      const saved = localStorage.getItem("liquimod_detail_pane_width");
      if (saved) {
        const w = parseInt(saved, 10);
        if (!isNaN(w) && w >= 300 && w <= 750) return w;
      }
    } catch {}
    return getDefaultDetailWidth();
  }

  function getInitialViewMode(): "gallery" | "list" {
    if (typeof window === "undefined") return "list";
    try {
      const saved = localStorage.getItem("liquimod_character_detail_view_mode");
      if (saved === "gallery" || saved === "list") return saved;
    } catch {}
    return "list";
  }

  let viewMode = $state<"gallery" | "list">(getInitialViewMode());
  let detailPaneOpen = $state(false);
  let viewportWidth = $state(typeof window !== "undefined" ? window.innerWidth : 1280);
  /** 窗口 <1050 或网格模式下，详情以覆盖抽屉呈现 */
  let narrow = $derived(viewportWidth < 1050);
  let overlay = $derived(viewMode === "gallery" || narrow);

  function setViewMode(mode: "gallery" | "list") {
    const changed = viewMode !== mode;
    viewMode = mode;
    // 与预览一致：切到网格或窄窗时收起面板，避免自动盖住列表；宽窗列表再进入时停靠展开
    detailPaneOpen = mode === "list" && !narrow;
    if (changed && selectedMod) void revealRow(selectedMod.id);
    try {
      localStorage.setItem("liquimod_character_detail_view_mode", mode);
    } catch {}
  }

  let mods = $state<ModDto[]>([]);
  let allCharacters = $state<CharacterSummary[]>([]);
  let reassignMods = $state<ModDto[] | null>(null);
  let checkedModIds = $state<Set<number>>(new Set());
  let lastAnchorId = $state<number | null>(null);
  let error = $state("");
  let loadingMods = $state(true);
  let readError = $state("");
  let renameTarget = $state<ModDto | null>(null);
  let renameOpen = $state(false);
  let renameKey = $state(0);
  let singleUninstallTarget = $state<ModDto | null>(null);
  let singleUninstallOpen = $state(false);
  let batchUninstallOpen = $state(false);
  let confirmationKey = $state("");
  const tagStore = currentTags();
  let sort = $state<ModSort>("recent");
  let selectedModId = $state<number | null>(null);
  let detailWidth = $state(getInitialDetailWidth());
  let isDragging = $state(false);
  let pendingModIds = $state<Set<number>>(new Set());
  let warnDialogOpen = $state(false);
  let importMenuAnchor = $state<HTMLElement | null>(null);
  let importMenuOpen = $state(false);
  let moreMenuAnchor = $state<HTMLElement | null>(null);
  let moreMenuOpen = $state(false);
  let sortMenuAnchor = $state<HTMLElement | null>(null);
  let sortMenuOpen = $state(false);
  let refreshSeq = 0;
  let loadedKey: string | null = null;
  let loadedRevision = -1;
  let resetOnLoad = false;

  let splitWidth = $state(0);
  const maxDetailWidth = $derived(
    Math.max(300, Math.min(750, (splitWidth || viewportWidth) - (overlay ? 0 : 340))),
  );
  let cancelDrag: (() => void) | undefined;

  $effect(() => {
    if (!workspaceActive) cancelDrag?.();
  });
  let effectiveWidth = $derived(Math.max(300, Math.min(maxDetailWidth, detailWidth)));

  let shown = $derived(sortMods(filterMods(mods, query, enabledFilter, conditions, tagStore?.byMod), sort));
  let enabledCount = $derived(mods.filter((mod) => mod.enabled).length);
  let offlineCount = $derived(mods.filter(isExternalOffline).length);
  let checkedModList = $derived(mods.filter((m) => checkedModIds.has(m.id)));
  let checkedExternalCount = $derived(
    checkedModList.filter((m) => m.storage_kind === "external").length,
  );
  let checkedManagedCount = $derived(checkedModList.length - checkedExternalCount);
  let hiddenSelectionCount = $derived(checkedModList.length
    ? checkedModList.length - shown.filter((mod) => checkedModIds.has(mod.id)).length
    : 0);
  let checkedEnable = $derived(planModToggle(checkedModList, true, modsDirConfigured, pendingModIds));
  let checkedDisable = $derived(planModToggle(checkedModList, false, modsDirConfigured, pendingModIds));
  let uninstallLabel = $derived(!checkedExternalCount ? "卸载" : checkedManagedCount ? "卸载并断开" : "断开");
  let selectionKey = $derived(JSON.stringify([
    currentKey(),
    checkedModList.map((m) => [m.id, m.storage_kind] as const).sort(([a], [b]) => a - b),
  ]));

  // 库刷新、分类移动或移除后，只保留仍在当前列表中的选择。筛选本身不清空勾选。
  $effect(() => {
    if (checkedModList.length !== checkedModIds.size) {
      checkedModIds = new Set(checkedModList.map((m) => m.id));
    }
    if (batchUninstallOpen && (gameRunning || selectionKey !== confirmationKey)) {
      batchUninstallOpen = false;
    }
  });

  let selectedMod = $derived(
    shown.find((m) => m.id === selectedModId) ?? (shown.length > 0 ? shown[0] : null)
  );

  $effect(() => {
    if (overlay && detailPaneOpen && !selectedMod) detailPaneOpen = false;
  });

  // 搜索或筛选可能使详情改为展示第一条结果。仅在条件改变时跟随，避免刷新抢走滚动位置。
  $effect(() => {
    void query;
    void enabledFilter;
    void conditions;
    untrack(() => {
      if (selectedMod) void revealRow(selectedMod.id);
    });
  });

  const sortChoices: { value: ModSort; label: string }[] = [
    { value: "custom", label: "自定义拖拽" },
    { value: "recent", label: "最新安装" },
    { value: "name", label: "按名称 A-Z" },
    { value: "enabled", label: "启用状态置顶" },
    { value: "size", label: "按文件大小" },
  ];
  let sortLabel = $derived(sortChoices.find((o) => o.value === sort)?.label ?? "最新安装");
  let sortMenuOptions = $derived<MenuOption[]>(
    sortChoices.filter((o) => !resourceOnly || o.value !== "enabled").map((o) => ({
      id: `sort-${o.value}`,
      label: o.label,
      chosen: o.value === sort,
      action: () => {
        if (sort === o.value) return;
        sort = o.value;
        if (selectedMod) void revealRow(selectedMod.id);
      },
    })),
  );

  function currentKey(): string {
    return JSON.stringify([libraryRoot, game, assetKind, character.internal_name, categoryId ?? null]);
  }

  function firstSelection(list: ModDto[]): number | null {
    const firstEnabled = list.find((m) => m.enabled);
    return (firstEnabled ?? list[0])?.id ?? null;
  }

  async function revealRow(id: number, focus = false) {
    const key = currentKey();
    await tick();
    if (!workspaceActive || key !== currentKey() || selectedMod?.id !== id || draggingModId !== null) return;
    const row = listContainerEl?.querySelector<HTMLElement>(`[data-mod-id="${id}"]`);
    if (focus) row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: focus ? "center" : "nearest", inline: "nearest" });
  }

  function locateMod(id: number) {
    // 定位只移动焦点，不打开遮罩详情，也不改变批量勾选或 Shift 选择起点。
    selectedModId = id;
    void revealRow(id, true);
  }

  function pendingFor(id: number): boolean {
    return pendingModIds.has(id);
  }

  function setPending(id: number, busy: boolean) {
    const next = new Set(pendingModIds);
    if (busy) next.add(id);
    else next.delete(id);
    pendingModIds = next;
  }

  function disabledReasonFor(mod: ModDto): string {
    if (isExternalOffline(mod)) return "外部源离线";
    if (resourceOnly) return "当前游戏仅管理资源";
    if (!modsDirConfigured) return "请先配置 Mods 目录";
    return "";
  }

  async function refreshMods(opts: { reset?: boolean } = {}) {
    // 首次读取被更新的索引请求取代时，初始化责任随之交给最新的响应。
    if (opts.reset) resetOnLoad = true;
    const seq = ++refreshSeq;
    const key = currentKey();
    loadingMods = true;
    readError = "";
    try {
      const next = await api.listMods(character.internal_name, categoryId);
      // 晚到的旧请求不得覆盖当前角色/分类，也不得重新打开用户关闭的抽屉
      if (seq !== refreshSeq || key !== currentKey()) return;
      const list = Array.isArray(next) ? next : [];
      const reset = resetOnLoad;
      resetOnLoad = false;
      mods = list;
      if (list.length === 0) {
        selectedModId = null;
        detailPaneOpen = false;
        return;
      }
      if (reset) {
        selectedModId = firstSelection(shown) ?? firstSelection(list);
        // 停靠（列表 + 宽窗）初始展开；窄窗或网格模式不自动盖住列表
        detailPaneOpen = !overlay;
        if (initialScrollTop != null) {
          await tick();
          if (seq === refreshSeq && key === currentKey() && listContainerEl) {
            listContainerEl.scrollTop = initialScrollTop;
          }
        } else if (detailPaneOpen && selectedMod) {
          void revealRow(selectedMod.id);
        }
      } else if (selectedModId == null || !list.some((m) => m.id === selectedModId)) {
        selectedModId = firstSelection(list);
      }
    } catch (e) {
      if (seq !== refreshSeq || key !== currentKey()) return;
      readError = String(e);
    } finally {
      if (seq === refreshSeq && key === currentKey()) loadingMods = false;
    }
  }

  async function closeDetail() {
    detailPaneOpen = false;
    await tick();
    const id = selectedModId;
    if (id != null && listContainerEl) {
      listContainerEl.querySelector<HTMLElement>(`[data-mod-id="${id}"]`)?.focus({ preventScroll: true });
    }
  }

  function handleRowSelect(e: MouseEvent | KeyboardEvent, mod: ModDto) {
    selectedModId = mod.id;
    if (e.ctrlKey || e.metaKey) {
      handleRowCheck(mod, !checkedModIds.has(mod.id));
      return;
    }
    if (e.shiftKey && lastAnchorId != null) {
      const anchorIdx = shown.findIndex((m) => m.id === lastAnchorId);
      const currIdx = shown.findIndex((m) => m.id === mod.id);
      if (anchorIdx !== -1 && currIdx !== -1) {
        const [start, end] = [Math.min(anchorIdx, currIdx), Math.max(anchorIdx, currIdx)];
        const next = new Set(checkedModIds);
        for (let i = start; i <= end; i++) {
          next.add(shown[i].id);
        }
        checkedModIds = next;
        return;
      }
    }
    if (e.shiftKey) {
      handleRowCheck(mod, true);
      return;
    }
    // 多选时不要用覆盖式抽屉遮住下一项。普通单击才打开详情。
    detailPaneOpen = true;
    if (checkedModIds.size > 0) clearSelection();
    lastAnchorId = mod.id;
  }

  function handleRowCheck(mod: ModDto, checked: boolean) {
    const next = new Set(checkedModIds);
    if (checked) {
      next.add(mod.id);
    } else {
      next.delete(mod.id);
    }
    checkedModIds = next;
    lastAnchorId = mod.id;
  }

  function selectAll() {
    checkedModIds = new Set(shown.map((m) => m.id));
  }

  function clearSelection() {
    const restore = document.activeElement?.closest(".lm-batch");
    checkedModIds = new Set();
    // 工具栏即将移除，焦点随最后一次勾选回到列表。搜索框和其他控件保留原焦点。
    if (!restore || !listContainerEl) return;
    const target = shown.find((mod) => mod.id === lastAnchorId) ?? selectedMod;
    const row = target && listContainerEl.querySelector<HTMLElement>(`[data-mod-id="${target.id}"]`);
    if (row) selectedModId = target.id;
    (row ?? listContainerEl).focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  }

  async function toggleGroup(items: ModDto[], enable: boolean) {
    const { targets, skipped } = planModToggle(items, enable, modsDirConfigured, pendingModIds);
    if (!targets.length) return;
    const key = currentKey();
    // 一次标记整组，避免串行提交期间从其他入口对后续条目重复操作。
    pendingModIds = new Set([...pendingModIds, ...targets.map((m) => m.id)]);
    error = "";
    let success = 0;
    let failed = 0;
    try {
      let source = mods;
      let byId = new Map(source.map((m) => [m.id, m]));
      for (const target of targets) {
        if (currentKey() !== key) return;
        if (source !== mods) {
          source = mods;
          byId = new Map(source.map((m) => [m.id, m]));
        }
        const mod = byId.get(target.id);
        if (!mod || (enable && disabledReasonFor(mod))) {
          failed++;
          continue;
        }
        if (mod.enabled === enable) continue;
        try {
          await api.setModEnabled(mod.id, enable);
          if (currentKey() !== key) return;
          const current = source === mods ? mod : mods.find((m) => m.id === mod.id);
          if (current) current.enabled = enable;
          success++;
        } catch {
          failed++;
        }
      }
      if (currentKey() !== key) return;
      const result = [`已批量${enable ? "启用" : "禁用"} ${success} 个 Mod`];
      if (skipped) result.push(skipped);
      if (failed) result.push(`${failed} 个失败`);
      (failed ? toastError : toast)(result.join("，"));
      onconfigured();
    } finally {
      const pending = new Set(pendingModIds);
      for (const { id } of targets) pending.delete(id);
      pendingModIds = pending;
    }
  }

  async function batchMoveCategory(cid: number | null) {
    const targets = checkedModList;
    if (targets.length === 0) return;
    let success = 0;
    let failed = 0;
    for (const m of targets) {
      try {
        await api.setModCategory(m.id, cid);
        m.category_id = cid;
        success++;
      } catch {
        failed++;
      }
    }
    if (failed === 0) {
      toast(`已批量移动 ${success} 个 Mod 分类`);
    } else {
      toastError(`已移动 ${success} 个 Mod 分类，${failed} 个失败`);
    }
    if (success) onconfigured();
    await refreshMods();
  }

  async function batchUninstall() {
    if (gameRunning) {
      toastError("游戏运行中，退出后可卸载 Mod");
      return;
    }
    if (confirmationKey !== selectionKey) return;
    const targets = checkedModList;
    confirmationKey = "";
    if (targets.length === 0) return;
    let managedSuccess = 0;
    let externalSuccess = 0;
    let failed = 0;
    let firstError = "";
    for (const m of targets) {
      try {
        await api.uninstallMod(m.id, m.target);
        if (m.storage_kind === "external") externalSuccess++;
        else managedSuccess++;
      } catch (e) {
        failed++;
        if (!firstError) firstError = String(e);
      }
    }
    const successParts: string[] = [];
    if (managedSuccess > 0) successParts.push(`已卸载 ${managedSuccess} 个托管 Mod`);
    if (externalSuccess > 0)
      successParts.push(`已断开 ${externalSuccess} 个外部 Mod 连接，源文件保持不变`);
    const successText = successParts.join("，");
    if (failed === 0) {
      toast(successText || "没有需要处理的 Mod");
    } else {
      toastError(
        `${successText ? `${successText}，` : ""}${failed} 个失败${firstError ? `：${firstError}` : ""}`,
      );
    }
    clearSelection();
    if (managedSuccess || externalSuccess) onconfigured();
    await refreshMods();
  }

  // 首次进入与切换角色/分类时加载；旧请求由 refreshSeq + key 校验作废
  $effect(() => {
    const key = currentKey();
    // 汇总刷新会替换角色对象。只有范围或仓库版本改变时才重新读取整个 Mod 列表。
    if (loadedKey === key && loadedRevision === libraryRevision) return;
    loadedRevision = libraryRevision;
    if (loadedKey === key) {
      void refreshMods();
      return;
    }
    cancelDrag?.();
    loadedKey = key;
    refreshSeq++;
    mods = [];
    selectedModId = null;
    detailPaneOpen = false;
    checkedModIds = new Set();
    lastAnchorId = null;
    contextMenu = null;
    error = "";
    void refreshMods({ reset: true });
  });

  async function changeVariant(mod: ModDto, variant: string | null): Promise<void> {
    if (pendingModIds.has(mod.id)) return;
    error = "";
    setPending(mod.id, true);
    try {
      await api.setModVariant(mod.id, variant);
      mod.active_variant = variant;
      await refreshMods();
      onconfigured();
    } catch (e) {
      error = String(e);
      await refreshMods();
      throw e;
    } finally {
      setPending(mod.id, false);
    }
  }
  async function toggle(mod: ModDto, next: boolean) {
    // 调用中按 ID 禁止重复提交；所有交互入口采用与开关相同的限制。
    if (pendingModIds.has(mod.id) || disabledReasonFor(mod)) return;
    const key = currentKey();
    const restore = rememberModFocus(listContainerEl, mod.id);
    error = "";
    setPending(mod.id, true);
    try {
      await api.setModEnabled(mod.id, next);
      if (key !== currentKey()) return;
      mod.enabled = next;
      onconfigured();
      await refreshMods();
    } catch (e) {
      if (key !== currentKey()) return;
      error = String(e);
      // 失败时重取后端真值，开关恢复真实状态
      await refreshMods();
    } finally {
      setPending(mod.id, false);
      await tick();
      const focused = restore?.(workspaceActive && key === currentKey());
      if (focused != null) selectedModId = focused;
    }
  }

  async function pickModsDir() {
    try {
      const path = await open({ directory: true, title: "选择 3Dmigoto Mods 目录" });
      if (typeof path === "string") {
        await api.chooseModsDir(path);
        onconfigured();
      }
    } catch (e) {
      error = String(e);
    }
  }

  async function renameMod(mod: ModDto, name: string): Promise<boolean> {
    error = "";
    try {
      await api.renameMod(mod.id, name);
      mod.name = name;
      onconfigured();
      return true;
    } catch (e) {
      error = String(e);
      return false;
    }
  }

  function requestRename(mod: ModDto) {
    if (gameRunning) return;
    renameTarget = mod;
    renameKey += 1;
    renameOpen = true;
  }

  function requestUninstall(mod: ModDto) {
    if (gameRunning) return;
    singleUninstallTarget = mod;
    singleUninstallOpen = true;
  }

  function requestBatchUninstall() {
    if (gameRunning || !checkedModList.length) return;
    confirmationKey = selectionKey;
    batchUninstallOpen = true;
  }

  async function handleRenameModConfirm(data: FormData) {
    const target = renameTarget;
    const name = String(data.get("name") ?? "").trim();
    if (!target || !name || name === target.name) return;
    const ok = await renameMod(target, name);
    if (ok) renameTarget = null;
  }

  async function uninstallMod(mod: ModDto) {
    error = "";
    try {
      await api.uninstallMod(mod.id, mod.target);
      mods = mods.filter((m) => m.id !== mod.id);
      if (selectedModId === mod.id) {
        const remaining = filterMods(mods, "", enabledFilter, conditions, tagStore?.byMod);
        selectedModId = remaining.length > 0 ? remaining[0].id : null;
        if (mods.length === 0) detailPaneOpen = false;
      }
      onconfigured();
      toast(mod.storage_kind === "external" ? "已断开外部 Mod，源文件保持不变" : "已移入「仓库管理 → 回收站」");
    } catch (e) {
      error = String(e);
    }
  }

  async function openModDir(mod: ModDto) {
    if (isExternalOffline(mod)) return;
    try {
      await api.openModFolder(mod.id);
    } catch (e) {
      error = String(e);
    }
  }

  function updateSelectedMod(id: number, patch: Partial<ModDto>) {
    if (selectedModId == null || id !== selectedModId) return;
    mods = mods.map((m) => (m.id === id ? { ...m, ...patch } : m));
  }

  async function moveCategory(mod: ModDto, targetCategoryId: number | null) {
    error = "";
    try {
      await api.setModCategory(mod.id, targetCategoryId);
      mod.category_id = targetCategoryId;
      // 仅当目标分类与当前分类视图不同，才把该 Mod 从本地列表移除
      if (targetCategoryId !== categoryId) {
        mods = mods.filter((m) => m.id !== mod.id);
        if (selectedModId === mod.id) {
          const remaining = filterMods(mods, "", enabledFilter, conditions, tagStore?.byMod);
          selectedModId = remaining.length > 0 ? remaining[0].id : null;
          if (mods.length === 0) detailPaneOpen = false;
        }
      }
      onconfigured();
    } catch (e) {
      error = String(e);
    }
  }

  import ContextMenu, { type MenuItem } from "$lib/components/ContextMenu.svelte";

  let contextMenu = $state<{
    x: number;
    y: number;
    items: MenuItem[];
  } | null>(null);

  function handleModContextMenu(e: MouseEvent, mod: ModDto) {
    if (!checkedModIds.has(mod.id)) {
      selectedModId = mod.id;
    }

    // 多选状态下的批量右键菜单
    if (checkedModIds.has(mod.id) && checkedModIds.size > 1) {
      const count = checkedModIds.size;
      const checked = checkedModList;
      const commonCategoryId =
        checked.length > 0 && checked.every((m) => m.category_id === checked[0].category_id)
          ? checked[0].category_id
          : undefined;
      const batchCategoryItems: MenuItem[] = [
        ...(commonCategoryId !== null
          ? [
              {
                id: "batch-cat-char",
                label: "角色 (默认)",
                action: () => batchMoveCategory(null),
              },
            ]
          : []),
        ...categories
          .filter((c) => c.id !== commonCategoryId)
          .map((c) => ({
            id: `batch-cat-${c.id}`,
            label: c.name,
            action: () => batchMoveCategory(c.id),
          })),
      ];

      contextMenu = {
        x: e.clientX,
        y: e.clientY,
        items: [
          ...(resourceOnly ? [] : [
          {
            id: "batch-enable",
            label: `批量启用 (${checkedEnable.targets.length} 项)`,
            icon: "enable",
            disabled: !!checkedEnable.reason,
            reason: checkedEnable.reason,
            action: () => void toggleGroup(checkedModList, true),
          },
          {
            id: "batch-disable",
            label: `批量禁用 (${checkedDisable.targets.length} 项)`,
            icon: "disable",
            disabled: !!checkedDisable.reason,
            reason: checkedDisable.reason,
            action: () => void toggleGroup(checkedModList, false),
          },
          ] satisfies MenuItem[]),
          {
            id: "batch-tags",
            label: "批量编辑标签…",
            icon: "tag",
            action: () => tagStore?.openEdit(checkedModList, hiddenSelectionCount),
          },
          ...(management ? [management.createMenu(checked.map((m) => m.id))] : []),
          {
            id: "batch-move",
            label: `批量移动到分类…`,
            icon: "category",
            children: batchCategoryItems,
          },
          { id: "d1", label: "", divider: true },
          {
            id: "batch-uninstall",
            label: `批量${uninstallLabel} (${count} 项)`,
            icon: "🗑️",
            danger: true,
            disabled: gameRunning,
            action: requestBatchUninstall,
          },
          {
            id: "clear-sel",
            label: "取消选择",
            shortcut: "Esc",
            action: clearSelection,
          },
        ],
      };
      return;
    }

    const toggleReason = disabledReasonFor(mod) || (pendingFor(mod.id) ? "正在处理此 Mod" : "");
    const categoryItems: MenuItem[] = [
      ...(mod.category_id !== null
        ? [
            {
              id: "cat-char",
              label: "角色 (默认)",
              action: () => moveCategory(mod, null),
            },
          ]
        : []),
      ...categories
        .filter((c) => c.id !== mod.category_id)
        .map((c) => ({
          id: `cat-${c.id}`,
          label: c.name,
          action: () => moveCategory(mod, c.id),
        })),
    ];

    contextMenu = {
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          id: "toggle-fav",
          label: mod.is_favorite ? "取消标为喜爱" : "标为喜爱 (置顶)",
          icon: mod.is_favorite ? "unfav" : "fav",
          action: () => toggleFavoriteMod(mod),
        },
        { id: "d0", label: "", divider: true },
        ...(resourceOnly ? [] : [
        {
          id: "toggle",
          label: mod.enabled ? "禁用此 Mod" : "启用此 Mod",
          icon: mod.enabled ? "disable" : "enable",
          shortcut: "Space",
          disabled: !!toggleReason,
          reason: toggleReason,
          action: () => toggle(mod, !mod.enabled),
        },
        ] satisfies MenuItem[]),
        {
          id: "open",
          label: "在资源管理器中定位",
          icon: "open",
          disabled: isExternalOffline(mod),
          reason: "外部源离线",
          action: () => openModDir(mod),
        },
        {
          id: "edit-tags",
          label: "编辑标签…",
          icon: "tag",
          action: () => tagStore?.openEdit([mod]),
        },
        ...(management ? [management.createMenu([mod.id])] : []),
        {
          id: "reassign",
          label: assetKind === "weapon" ? "重新分配武器…" : "重新分配角色…",
          icon: "detail",
          disabled: gameRunning,
          action: () => {
            reassignMods = [mod];
          },
        },
        {
          id: "move",
          label: "移动到分类…",
          icon: "category",
          children: categoryItems,
        },
        {
          id: "rename",
          label: "重命名…",
          icon: "rename",
          disabled: gameRunning,
          action: () => requestRename(mod),
        },
        { id: "d1", label: "", divider: true },
        {
          id: "uninstall",
          label: mod.storage_kind === "external" ? "断开外部连接" : "卸载此 Mod",
          icon: "uninstall",
          danger: true,
          disabled: gameRunning,
          shortcut: "Del",
          action: () => requestUninstall(mod),
        },
      ],
    };
  }

  let draggingModId = $state<number | null>(null);
  let dragOrderIds = $state<number[] | null>(null);
  let dragPreviewRect = $state<{ left: number; width: number; height: number } | null>(null);
  let dragPreviewTop = $state(0);
  let dragPointerOffsetY = 0;
  let listContainerEl: HTMLElement | null = $state(null);
  let dragOverlayHostEl: HTMLElement | null = $state(null);
  let displayedMods = $derived(
    dragOrderIds
      ? dragOrderIds
          .map((id) => shown.find((mod) => mod.id === id))
          .filter((mod): mod is ModDto => mod != null)
      : shown,
  );
  let draggedMod = $derived(
    draggingModId == null ? null : mods.find((mod) => mod.id === draggingModId) ?? null,
  );

  async function toggleFavoriteMod(mod: ModDto) {
    const key = currentKey();
    const restore = rememberModFocus(listContainerEl, mod.id);
    try {
      const next = await api.toggleFavoriteMod(mod.id);
      if (key !== currentKey()) return;
      mod.is_favorite = next;
      onfavoritechange?.();
      toast(next ? `已将「${mod.name}」标为喜爱并置顶` : `已取消「${mod.name}」的喜爱`);
    } catch (e) {
      toastError(String(e));
    } finally {
      await tick();
      restore?.(workspaceActive && key === currentKey());
    }
  }

  function handleStartPointerDrag(e: PointerEvent, mod: ModDto) {
    if (e.button !== 0) return;
    e.preventDefault();

    const row = (e.currentTarget as HTMLElement | null)?.closest<HTMLElement>('[role="listitem"]');
    if (!row || !dragOverlayHostEl || !shown.some((item) => item.id === mod.id)) return;
    const rect = row.getBoundingClientRect();
    const hostRect = dragOverlayHostEl.getBoundingClientRect();

    cancelDrag?.();
    const originalOrder = shown.map((item) => item.id);
    draggingModId = mod.id;
    dragOrderIds = originalOrder;
    dragPreviewRect = {
      left: rect.left - hostRect.left,
      width: rect.width,
      height: rect.height,
    };
    dragPointerOffsetY = e.clientY - rect.top;
    dragPreviewTop = rect.top - hostRect.top;

    function onPointerMove(ev: PointerEvent) {
      if (draggingModId == null || !dragOrderIds || !listContainerEl || !dragOverlayHostEl) return;
      ev.preventDefault();
      dragPreviewTop =
        ev.clientY - dragPointerOffsetY - dragOverlayHostEl.getBoundingClientRect().top;

      const listRect = listContainerEl.getBoundingClientRect();
      const edge = 44;
      if (ev.clientY < listRect.top + edge) {
        listContainerEl.scrollTop -= Math.ceil((listRect.top + edge - ev.clientY) / 6);
      } else if (ev.clientY > listRect.bottom - edge) {
        listContainerEl.scrollTop += Math.ceil((ev.clientY - (listRect.bottom - edge)) / 6);
      }

      const rows = Array.from(listContainerEl.querySelectorAll<HTMLElement>('[data-mod-id]'))
        .filter((item) => Number(item.dataset.modId) !== draggingModId);
      let insertionIndex = 0;
      for (const item of rows) {
        const itemRect = item.getBoundingClientRect();
        if (ev.clientY > itemRect.top + itemRect.height / 2) insertionIndex++;
      }

      const nextOrder = dragOrderIds.filter((id) => id !== draggingModId);
      nextOrder.splice(insertionIndex, 0, draggingModId);
      if (nextOrder.some((id, index) => id !== dragOrderIds?.[index])) {
        dragOrderIds = nextOrder;
      }
    }

    cancelDrag = trackPointerDrag(e, onPointerMove, (release) => {
      cancelDrag = undefined;
      const visibleIds = dragOrderIds;
      draggingModId = null;
      dragOrderIds = null;
      dragPreviewRect = null;
      if (!release || !visibleIds || !workspaceActive) return;
      // 刷新、筛选可能在拖动中改变可见列表。只提交起始列表的同一组条目。
      if (shown.length !== originalOrder.length || shown.some((m, i) => m.id !== originalOrder[i])) return;
      if (visibleIds.some((id, i) => id !== originalOrder[i])) void saveOrder(visibleIds);
    });
  }

  async function saveOrder(visibleIds: number[]) {
    const fullIds = mergeVisibleOrder(sortMods(mods, sort).map((item) => item.id), visibleIds);
    const positions = new Map(fullIds.map((id, index) => [id, index]));
    mods = mods.map((item) => ({ ...item, sort_order: positions.get(item.id) ?? item.sort_order }));
    sort = "custom";
    try {
      await api.reorderMods(fullIds);
      toast("已更新 Mod 自定义排序");
    } catch (err) {
      toastError(String(err));
      await refreshMods();
    }
  }

  function onListKeydown(e: KeyboardEvent) {
    if (draggingModId !== null || !workspaceActive || !selectedMod) return;
    const grid = listContainerEl?.querySelector<HTMLElement>("[role=list]");
    if (!grid) return;
    const selected = grid.querySelector<HTMLElement>(`[data-mod-id="${selectedMod.id}"]`);
    const target = navigateGrid(e, grid, "[data-mod-id]", selected);
    if (target) selectedModId = Number(target.dataset.modId);
  }

  $effect(() => {
    if (workspaceActive && contextMenu) {
      return pushEscHandler(() => {
        contextMenu = null;
        return true;
      });
    }
  });

  $effect(() => {
    if (workspaceActive && checkedModIds.size > 0) {
      return pushEscHandler(() => {
        clearSelection();
        return true;
      });
    }
  });

  $effect(() => {
    if (workspaceActive && detailPaneOpen && checkedModIds.size === 0 && !contextMenu && !warnDialogOpen) {
      return pushEscHandler(() => {
        void closeDetail();
        return true;
      });
    }
  });

  onMount(() => {
    viewportWidth = window.innerWidth;
    const handleResize = () => {
      // 宽度变化只切换摆放方式（停靠/覆盖），不改动抽屉开合状态
      viewportWidth = window.innerWidth;
    };
    window.addEventListener("resize", handleResize);
    void (assetKind === "weapon" ? api.getWeapons() : api.getCharacters())
      .then((res) => {
        allCharacters = res.map((item) => ({
          internal_name: item.internal_name,
          display_name: item.display_name,
          image: item.image,
          total: item.total,
          enabled: item.enabled,
        }));
      })
      .catch(() => {});

    function handleKey(e: KeyboardEvent) {
      if (!workspaceActive || e.isComposing || e.defaultPrevented || draggingModId !== null || isDragging) return;
      // 模态对话框打开时由对话框接管按键，避免触发底层列表的快捷键
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const onControl = Boolean(
        target?.closest?.("button, a, [role='button'], [role='switch'], [role='menuitem'], [role='option'], [role='separator']"),
      );
      if ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A")) {
        if (onControl && !target?.closest?.("[data-mod-id]")) return;
        e.preventDefault();
        selectAll();
        return;
      }
      if (e.key === "Escape" && checkedModIds.size > 0) {
        e.preventDefault();
        clearSelection();
        return;
      }
      // 原生 disabled 在等待 IPC 时会使开关短暂失焦，不能把连续按键转发给另一项。
      if (target === document.body && pendingModIds.size) return;
      const single = checkedModList[0] ?? selectedMod;
      if (e.key === " " && single && checkedModIds.size <= 1) {
        // 焦点在按钮/开关上时保留原生 Space 激活，不再误切换“选中行”
        if (onControl) return;
        e.preventDefault();
        if (!disabledReasonFor(single) && !pendingFor(single.id)) {
          toggle(single, !single.enabled);
        }
        return;
      }
      if (e.key === "Delete") {
        if (onControl) return;
        e.preventDefault();
        if (gameRunning) return;
        if (checkedModIds.size > 1) {
          requestBatchUninstall();
        } else if (single) {
          requestUninstall(single);
        }
        return;
      }
    }

    window.addEventListener("keydown", handleKey);
    return () => {
      cancelDrag?.();
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleResize);
    };
  });

  function updateDetailWidth(width: number, save: boolean) {
    detailWidth = Math.round(Math.max(300, Math.min(maxDetailWidth, width)));
    if (save) {
      try {
        localStorage.setItem("liquimod_detail_pane_width", String(detailWidth));
      } catch {}
    }
  }

  function resizeByKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    let width: number;
    switch (e.key) {
      case "ArrowLeft": width = effectiveWidth + 16; break;
      case "ArrowRight": width = effectiveWidth - 16; break;
      case "Home": width = 300; break;
      case "End": width = maxDetailWidth; break;
      default: return;
    }
    e.preventDefault();
    updateDetailWidth(width, true);
  }

  function startDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    cancelDrag?.();
    isDragging = true;
    const startWidth = effectiveWidth;
    const originalWidth = detailWidth;
    const widthAt = (event: PointerEvent) => startWidth + e.clientX - event.clientX;
    let frame = 0;
    cancelDrag = trackPointerDrag(e, (event) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => updateDetailWidth(widthAt(event), false));
    }, (release) => {
      cancelAnimationFrame(frame);
      isDragging = false;
      cancelDrag = undefined;
      if (release) updateDetailWidth(widthAt(release), true);
      else detailWidth = originalWidth;
    });
  }

  async function handleConnectFolder() {
    if (!isTauri()) {
      toastError("浏览器预览不支持原生目录选择，请在桌面版操作");
      return;
    }
    try {
      const selected = await open({
        multiple: true,
        directory: true,
        title: "选择要直接连接的 Mod 文件夹",
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      let connected = 0;
      const failures: string[] = [];
      for (const path of paths) {
        try {
          await api.connectExternalMod(path, character.internal_name);
          connected += 1;
        } catch (e) {
          failures.push(String(e));
        }
      }
      await refreshMods();
      onconfigured();
      if (failures.length === 0) {
        toast(`已连接 ${connected} 个外部 Mod，源文件不会被复制`);
      } else {
        toastError(`已连接 ${connected} 个，${failures.length} 个失败：${failures[0]}`);
      }
    } catch (e) {
      toastError(String(e));
    }
  }
</script>

<div
  class="lm-detail flex flex-col flex-1 h-full min-h-0"
  class:lm-dragging={isDragging}
  class:lm-weapon-detail={assetKind === "weapon"}
>
  <PageHeading title={character.display_name} back={onback}>
    {#snippet avatar()}
      <span class="lm-avatar" style={portraitVars(character.image)}>
        <PortraitImage image={character.image} {game} kind={assetKind} eager>
          <span class="lm-avatar-initial" aria-hidden="true">{character.display_name.slice(0, 1)}</span>
        </PortraitImage>
      </span>
    {/snippet}

    {#snippet meta()}
      {#if assetMeta}<span>{assetMeta}</span>{/if}
      <span>{mods.length} 个 Mod{#if !resourceOnly} · {enabledCount} 已启用{/if}</span>
    {/snippet}

    {#snippet actions()}
      <div class="lm-segment" role="group" aria-label="视图切换">
        <button
          type="button"
          class="lm-icon"
          aria-label="列表视图"
          title="列表视图"
          aria-pressed={viewMode === "list"}
          onclick={() => setViewMode("list")}
        >
          <IconList size={16} />
        </button>
        <button
          type="button"
          class="lm-icon"
          aria-label="卡片网格视图"
          title="卡片网格视图"
          aria-pressed={viewMode === "gallery"}
          onclick={() => setViewMode("gallery")}
        >
          <IconGrid size={16} />
        </button>
      </div>
      <button
        type="button"
        class="lm-icon lm-outline"
        aria-label="更多操作"
        title="更多操作"
        aria-haspopup="menu"
        aria-expanded={moreMenuOpen}
        onclick={openMoreMenu}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5.5" cy="12" r="1.6" />
          <circle cx="12" cy="12" r="1.6" />
          <circle cx="18.5" cy="12" r="1.6" />
        </svg>
      </button>
      <div class="lm-collection-tools">
        <PresetMenu onapplied={handlePresetApplied} applyDisabled={gameRunning} />
        <button
          type="button"
          class="lm-plain lm-sort"
          aria-haspopup="menu"
          aria-expanded={sortMenuOpen}
          aria-label={`排序 · ${sortLabel}`}
          title="排序"
          onclick={openSortMenu}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m7 4-3 3h6L7 4ZM7 7v13M17 20l3-3h-6l3 3ZM17 17V4" />
          </svg>
          <span>{sortLabel}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </div>
      <span class="lm-vline" aria-hidden="true"></span>
      <button
        type="button"
        class="lm-primary"
        disabled={gameRunning}
        title={gameRunning ? "导入 Mod · 游戏运行中，退出后可操作" : "导入 Mod"}
        aria-haspopup="menu"
        aria-expanded={onimport ? undefined : importMenuOpen}
        onclick={handleImportClick}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        导入 Mod
      </button>
    {/snippet}
  </PageHeading>

  {#if (!resourceOnly && !modsDirConfigured) || (warnMultipleEnabled && enabledCount > 1) || offlineCount > 0}
    <div class="lm-notices">
      {#if !resourceOnly && !modsDirConfigured}
        <InlineNotice
          tone="warn"
          title="尚未配置 3Dmigoto Mods 目录"
          detail="Mod 启停与部署暂不可用；请选择目录完成配置。"
        >
          {#snippet actions()}
            <button type="button" class="lm-outline" onclick={pickModsDir}>配置目录</button>
          {/snippet}
        </InlineNotice>
      {/if}
      {#if warnMultipleEnabled && enabledCount > 1}
        <InlineNotice
          tone="warn"
          title={`已同时启用 ${enabledCount} 个 Mod`}
          detail="多个 Mod 可能修改相同的外观或材质；画面异常时可在列表中依次禁用以排查。"
        >
          {#snippet actions()}
            <button type="button" class="lm-outline" onclick={() => (warnDialogOpen = true)}>了解风险</button>
          {/snippet}
        </InlineNotice>
      {/if}
      {#if offlineCount > 0}
        <InlineNotice
          tone="warn"
          title={`${offlineCount} 个外部 Mod 的源目录不可用`}
          detail="恢复源目录或盘符后，才能再次启用或打开这些 Mod。"
        />
      {/if}
    </div>
  {/if}

  <div class="lm-split" bind:clientWidth={splitWidth}>
    <div
      bind:this={dragOverlayHostEl}
      class="lm-collection"
      data-drag-overlay-host
      inert={overlay && detailPaneOpen && selectedMod ? true : undefined}
    >
      {#key currentKey()}
        <ModFilterBar
          {mods}
          {shown}
          {sort}
          bind:query
          bind:enabledFilter
          bind:conditions
          selectedId={selectedMod?.id}
          disabled={draggingModId !== null || !workspaceActive}
          onlocate={locateMod}
        />
      {/key}

      {#if error}
        <p class="lm-detail-error" role="alert">{error}</p>
      {/if}
      {#if readError && mods.length}
        <p class="lm-detail-error" role="alert">
          刷新失败，已保留上次结果。{readError}
          <button type="button" class="lm-outline" onclick={() => refreshMods()}>重新加载</button>
        </p>
      {/if}

      <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
      <div
        bind:this={listContainerEl}
        class="lm-modscroll lm-scroll"
        class:lm-grabbing={draggingModId !== null}
        role="region"
        aria-label={viewMode === "gallery" ? "Mod 卡片网格" : "Mod 列表"}
        tabindex="0"
        onkeydown={onListKeydown}
      >
        {#if !mods.length && (loadingMods || readError)}
          <CollectionStatus
            label="Mod 列表"
            error={readError}
            layout={viewMode === "gallery" ? "gallery" : "rows"}
            onretry={() => refreshMods({ reset: true })}
          />
        {:else if shown.length > 0}
          <div class={viewMode === "gallery" ? "lm-gallery" : "lm-listing"} role="list">
            {#if viewMode === "gallery"}
              {#each shown as mod (mod.id)}
                <ModGalleryCard
                  {mod}
                  {categories}
                  {character}
                  selected={selectedMod?.id === mod.id}
                  checked={checkedModIds.has(mod.id)}
                  isMultiSelectMode={checkedModIds.size > 0}
                  mutationLocked={gameRunning}
                  pending={pendingFor(mod.id)}
                  disabledReason={disabledReasonFor(mod)}
                  ontoggle={(next) => toggle(mod, next)}
                  ontogglefavorite={() => toggleFavoriteMod(mod)}
                  onselect={(e) => handleRowSelect(e, mod)}
                  oncheck={(checked) => handleRowCheck(mod, checked)}
                  onmenu={handleModContextMenu}
                />
              {/each}
            {:else}
              {#each displayedMods as mod (mod.id)}
                <ModRow
                  {mod}
                  {categories}
                  {character}
                  selected={selectedMod?.id === mod.id}
                  checked={checkedModIds.has(mod.id)}
                  isMultiSelectMode={checkedModIds.size > 0}
                  dragPlaceholder={draggingModId === mod.id}
                  mutationLocked={gameRunning}
                  pending={pendingFor(mod.id)}
                  disabledReason={disabledReasonFor(mod)}
                  onstartdrag={handleStartPointerDrag}
                  ontoggle={(next) => toggle(mod, next)}
                  ontogglefavorite={() => toggleFavoriteMod(mod)}
                  onrename={(name) => renameMod(mod, name)}
                  onuninstall={() => uninstallMod(mod)}
                  onopen={() => openModDir(mod)}
                  onmove={(cid) => moveCategory(mod, cid)}
                  onselect={(e) => handleRowSelect(e, mod)}
                  oncheck={(checked) => handleRowCheck(mod, checked)}
                  onmenu={handleModContextMenu}
                />
              {/each}
            {/if}
          </div>
        {:else}
          <EmptyState
            title={mods.length === 0 ? "还没有 Mod" : "没有匹配的 Mod"}
            description={mods.length === 0
              ? (gameRunning ? "退出游戏后即可导入。" : "拖入压缩包，或选择导入方式。")
              : "更改搜索词或恢复全部筛选。"}
            variant={mods.length === 0 ? "lian" : "lookup"}
          >
            {#if mods.length === 0}
              <button
                type="button"
                class="lm-outline"
                disabled={gameRunning}
                onclick={handleEmptyImport}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                导入 Mod
              </button>
            {:else}
              <button type="button" class="lm-outline" onclick={clearFilters}>清除筛选</button>
            {/if}
          </EmptyState>
        {/if}
      </div>

      {#if draggedMod && dragPreviewRect}
        <div
          class="lm-listing lm-dragpreview absolute z-[100] pointer-events-none"
          style={`left: ${dragPreviewRect.left}px; top: ${dragPreviewTop}px; width: ${dragPreviewRect.width}px; height: ${dragPreviewRect.height}px;`}
          aria-hidden="true"
          data-drag-preview
        >
          <ModRow
            mod={draggedMod}
            {categories}
            {character}
            dragPreview={true}
            mutationLocked={gameRunning}
            pending={pendingFor(draggedMod.id)}
            disabledReason={disabledReasonFor(draggedMod)}
            ontoggle={() => {}}
            onrename={async () => false}
            onuninstall={async () => {}}
            onopen={() => {}}
            onmove={() => {}}
          />
        </div>
      {/if}

      <BatchActionBar
        selectedCount={checkedModIds.size}
        {hiddenSelectionCount}
        {uninstallLabel}
        entityLabel={assetKind === "weapon" ? "武器" : "角色"}
        enableReason={checkedEnable.reason}
        disableReason={checkedDisable.reason}
        enableHint={`启用 ${checkedEnable.targets.length} 个 Mod${checkedEnable.skipped ? "，" + checkedEnable.skipped : ""}`}
        {categories}
        destructiveLocked={gameRunning}
        onEnableAll={() => void toggleGroup(checkedModList, true)}
        onDisableAll={() => void toggleGroup(checkedModList, false)}
        onEditTags={tagStore ? () => tagStore.openEdit(checkedModList, hiddenSelectionCount) : undefined}
        onMoveCategory={batchMoveCategory}
        onReassignCharacter={() => {
          if (checkedModList.length) reassignMods = checkedModList;
        }}
        onRequestUninstall={requestBatchUninstall}
        onClearSelection={clearSelection}
      />
    </div>

    {#if detailPaneOpen && selectedMod}
      {#if overlay}
        <button
          type="button"
          class="lm-shade"
          aria-label="关闭详情浮层"
          title="关闭详情"
          onclick={closeDetail}
        ></button>
      {:else}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
        <div
          role="separator"
          tabindex="0"
          aria-valuemin={300}
          aria-valuemax={maxDetailWidth}
          aria-valuenow={effectiveWidth}
          aria-valuetext={`详情面板 ${effectiveWidth} 像素`}
          aria-orientation="vertical"
          aria-label="拖拽调节详情面板宽度"
          class="lm-splitter"
          title="拖拽调节详情面板宽度"
          onpointerdown={startDrag}
          onkeydown={resizeByKey}
        >
          <span></span>
        </div>
      {/if}
      <ModDetailPane
        mod={selectedMod}
        {categories}
        {character}
        overlay={overlay}
        width={effectiveWidth}
        pending={pendingFor(selectedMod.id)}
        disabledReason={disabledReasonFor(selectedMod)}
        variantLocked={gameRunning}
        mutationLocked={gameRunning}
        ontoggle={(next) => selectedMod && toggle(selectedMod, next)}
        onrename={(name) => selectedMod ? renameMod(selectedMod, name) : Promise.resolve(false)}
        onuninstall={() => selectedMod ? uninstallMod(selectedMod) : Promise.resolve()}
        onopen={() => (selectedMod ? openModDir(selectedMod) : Promise.resolve())}
        onmove={(cid) => selectedMod && moveCategory(selectedMod, cid)}
        onvariantchange={(variant) => selectedMod ? changeVariant(selectedMod, variant) : Promise.resolve()}
        onmodchange={updateSelectedMod}
        onclose={closeDetail}
      />
    {/if}
  </div>

  {#if importMenuOpen && importMenuAnchor}
    <MenuPopover
      anchor={importMenuAnchor}
      options={importOptions}
      label="导入 Mod"
      onclose={() => (importMenuOpen = false)}
    />
  {/if}

  {#if sortMenuOpen && sortMenuAnchor}
    <MenuPopover
      anchor={sortMenuAnchor}
      options={sortMenuOptions}
      label="排序"
      onclose={() => (sortMenuOpen = false)}
    />
  {/if}

  {#if moreMenuOpen && moreMenuAnchor}
    <MenuPopover
      anchor={moreMenuAnchor}
      options={moreOptions()}
      label="更多操作"
      onclose={() => (moreMenuOpen = false)}
    />
  {/if}

  {#if contextMenu}
    <ContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      items={contextMenu.items}
      onclose={() => (contextMenu = null)}
    />
  {/if}

  {#if renameTarget}
    <Dialog bind:open={renameOpen} title="重命名 Mod" confirmLabel="保存" onconfirm={handleRenameModConfirm}>
      {#key renameKey}
        <label>
          新名称
          <input
            class="lm-field"
            name="name"
            required
            pattern=".*\S.*"
            value={renameTarget.name}
            aria-label="新 Mod 名称"
          />
        </label>
      {/key}
    </Dialog>
  {/if}

  <Dialog
    bind:open={singleUninstallOpen}
    title={singleUninstallTarget?.storage_kind === "external" ? "断开外部连接" : "卸载 Mod"}
    confirmLabel={singleUninstallTarget?.storage_kind === "external" ? "确认断开" : "确认卸载"}
    danger
    onconfirm={() => {
      const target = singleUninstallTarget;
      singleUninstallTarget = null;
      if (target) void uninstallMod(target);
    }}
  >
    {#if singleUninstallTarget}
      <p>
        {singleUninstallTarget.storage_kind === "external"
          ? `确定要断开外部 Mod「${singleUninstallTarget.name}」吗？源文件不会被删除。`
          : `确定要卸载「${singleUninstallTarget.name}」吗？可在「仓库管理 → 回收站」恢复。`}
      </p>
    {/if}
  </Dialog>

  <Dialog
    bind:open={batchUninstallOpen}
    title={checkedExternalCount === 0 ? "批量卸载 Mod" : checkedManagedCount ? "卸载并断开外部连接" : "批量断开外部连接"}
    confirmLabel={checkedExternalCount > 0 && checkedManagedCount === 0
      ? "全部断开"
      : checkedExternalCount > 0
        ? "卸载并断开"
        : "全部卸载"}
    danger
    onconfirm={() => void batchUninstall()}
  >
    {#if hiddenSelectionCount > 0}
      <p class="lm-warning">所选项目中有 {hiddenSelectionCount} 项不在当前筛选结果中。</p>
    {/if}
    {#if checkedManagedCount === 0 && checkedExternalCount > 0}
      <p>
        确定要批量断开选中的 {checkedExternalCount} 个外部 Mod 吗？仅移除 LiquiMod 索引与部署，源文件不会被删除。
      </p>
    {:else if checkedExternalCount > 0}
      <p>
        确定要批量处理选中的 {checkedModIds.size} 个 Mod 吗？其中 {checkedManagedCount} 个托管 Mod
        将移入回收站，{checkedExternalCount} 个外部 Mod 仅断开连接，源文件不会被删除。
      </p>
    {:else}
      <p>确定要批量卸载选中的 {checkedModIds.size} 个 Mod 吗？可在「仓库管理 → 回收站」恢复。</p>
    {/if}
  </Dialog>

  {#if warnDialogOpen}
    <Dialog bind:open={warnDialogOpen} title="多 Mod 风险">
      <p>
        {enabledCount} 个 Mod 同时启用，可能修改相同的外观或材质。如果画面异常，可在列表中依次禁用以排查。
      </p>
    </Dialog>
  {/if}

  {#if reassignMods && reassignMods.length > 0}
    <ReassignCharacterModal
      mod={reassignMods[0]}
      mods={reassignMods}
      currentCharacter={character.internal_name}
      characters={allCharacters}
      {game}
      {assetKind}
      entityLabel={assetKind === "weapon" ? "武器" : "角色"}
      onClose={() => (reassignMods = null)}
      onReassigned={(target, result) => {
        const succeededIds = result ? result.succeeded : (reassignMods?.map((m) => m.id) ?? []);
        if (succeededIds.length > 0) {
          onconfigured();
          const succeeded = new Set(succeededIds);
          mods = mods.filter((m) => !succeeded.has(m.id));
          if (selectedModId != null && succeeded.has(selectedModId)) {
            const remaining = filterMods(mods, "", enabledFilter, conditions, tagStore?.byMod);
            selectedModId = remaining.length > 0 ? remaining[0].id : null;
            if (mods.length === 0) detailPaneOpen = false;
          }
        }
        if (result && result.failed.length > 0) {
          const failedIds = new Set(result.failed.map((f) => f.id));
          checkedModIds = new Set([...checkedModIds].filter((id) => failedIds.has(id)));
        } else {
          clearSelection();
        }
        void refreshMods();
      }}
    />
  {/if}
</div>

<style>
  .lm-detail.lm-dragging {
    cursor: col-resize;
    user-select: none;
  }
  .lm-avatar-initial {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    font-size: 14px;
    font-weight: 600;
    color: var(--lm-sub);
  }
  .lm-collection {
    position: relative;
    min-height: 0;
  }
  .lm-listing.lm-dragpreview {
    display: block;
  }
  .lm-modscroll.lm-grabbing {
    cursor: grabbing;
  }
  .lm-modscroll.lm-grabbing * {
    cursor: grabbing;
  }
  .lm-detail-error {
    margin: 10px var(--lm-edge) 0;
    font-size: 13px;
    color: var(--lm-bad);
    overflow-wrap: anywhere;
    flex: none;
  }
  .lm-splitter {
    width: 9px;
    margin: 0 -4.5px;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: col-resize;
    touch-action: none;
    z-index: 3;
    user-select: none;
  }
  .lm-splitter span {
    width: 3px;
    height: 42px;
    border-radius: 999px;
    background: var(--lm-border);
    transition: background 0.14s, height 0.14s;
  }
  .lm-splitter:focus-visible span,
  .lm-splitter:hover span,
  .lm-splitter:active span {
    background: var(--lm-accent);
    height: 72px;
  }
  .lm-shade {
    cursor: default;
    border: none;
    padding: 0;
  }
  .lm-detail :global(.lm-warnText.lm-plain) {
    height: 24px;
    padding: 0 5px;
  }
  .lm-detail :global(.lm-warnText.lm-plain svg) {
    width: 14px;
    height: 14px;
  }
</style>
