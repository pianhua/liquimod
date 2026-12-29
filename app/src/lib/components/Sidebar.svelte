<script lang="ts">
  import type { CategoryDto } from "$lib/api";
  import type { View } from "$lib/view";
  import {
    IconUser,
    IconHeart,
    IconFolder,
    IconPackage,
    IconSparkles,
    IconLayers,
    IconTag,
    IconShieldCheck,
    IconSettings,
    IconChevronDown,
    IconPower,
    IconSword,
    IconWings,
  } from "$lib/components/icons";
  import MenuPopover, { type MenuOption } from "./MenuPopover.svelte";

  let {
    view,
    categories,
    charCatName,
    gameName = "崩坏：星穹铁道",
    favCount = 0,
    collapsed = false,
    showSettings = false,
    showDiagnostics = false,
    gameRunning = false,
    resourceOnly = false,
    onprofiles,
    launchBusy = false,
    launchStage = "",
    workMode = "play",
    onnavigate,
    onopensettings,
    onopendiagnostics,
    onmanage,
    onnewcategory,
    oncategorymenu,
    ontoggleworkmode,
    onlaunch,
    onlaunchnative,
    onlaunchofficial,
  }: {
    view: View;
    categories: CategoryDto[];
    charCatName: string;
    gameName?: string;
    favCount?: number;
    collapsed?: boolean;
    showSettings?: boolean;
    showDiagnostics?: boolean;
    gameRunning?: boolean;
    resourceOnly?: boolean;
    onprofiles?: () => void;
    launchBusy?: boolean;
    launchStage?: string;
    workMode?: "play" | "dev";
    onnavigate: (v: View) => void;
    onopensettings?: () => void;
    onopendiagnostics?: () => void;
    onmanage?: () => void;
    onnewcategory?: () => void;
    oncategorymenu?: (c: CategoryDto, x: number, y: number) => void;
    ontoggleworkmode?: () => void;
    onlaunch?: () => void;
    onlaunchnative?: () => void;
    onlaunchofficial?: () => void;
  } = $props();

  let menuAnchor = $state<HTMLElement | null>(null);
  let modeButton = $state<HTMLButtonElement>();
  let menuOpen = $state(false);

  const fixedTypes = $derived(
    categories.filter((c) => c.kind != null).sort((a, b) => a.ord - b.ord),
  );
  const customTypes = $derived(
    categories.filter((c) => c.kind == null).sort((a, b) => a.ord - b.ord),
  );

  const modeLabel = $derived(workMode === "dev" ? "抓取模式" : "游玩模式");
  const inLibrary = $derived(!showSettings && !showDiagnostics);
  const favoritesActive = $derived(inLibrary && view.kind === "favorites");

  function isCategoryActive(id: number): boolean {
    if (!inLibrary) return false;
    if (view.kind === "type") return view.id === id;
    if (view.kind === "character" || view.kind === "weapon") {
      return (view.categoryId ?? null) === id;
    }
    return false;
  }

  const homeActive = $derived(
    inLibrary && (view.kind === "home" || (view.kind === "character" && view.categoryId == null)),
  );

  function openMenu(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    if (menuOpen && menuAnchor === el) {
      menuOpen = false;
      return;
    }
    menuAnchor = el;
    menuOpen = true;
  }

  const launchOptions = $derived.by((): MenuOption[] => {
    const launch: MenuOption[] = gameRunning
      ? [{ id: "running", label: "游戏运行中，退出后可重新启动", disabled: true }]
      : [
          { id: "launch", label: "模组启动", disabled: launchBusy, action: () => onlaunch?.() },
          { id: "native", label: "纯净启动", disabled: launchBusy, action: () => onlaunchnative?.() },
          { id: "official", label: "官方启动器", disabled: launchBusy, action: () => onlaunchofficial?.() },
        ];
    return [
      ...launch,
      { id: "divider", label: "", divider: true },
      {
        id: "mode-play",
        label: "游玩模式",
        chosen: workMode === "play",
        disabled: gameRunning,
        reason: gameRunning ? "游戏运行中，退出后可切换工作模式" : undefined,
        action: () => !gameRunning && workMode !== "play" && ontoggleworkmode?.(),
      },
      {
        id: "mode-dev",
        label: "抓取模式",
        chosen: workMode === "dev",
        disabled: gameRunning,
        reason: gameRunning ? "游戏运行中，退出后可切换工作模式" : undefined,
        action: () => !gameRunning && workMode !== "dev" && ontoggleworkmode?.(),
      },
    ];
  });
</script>

<aside class="lm-nav" aria-label="分类导航">
  <div class="lm-navscroll">
    <button
      type="button"
      class="lm-navitem"
      class:lm-active={homeActive}
      aria-current={homeActive ? "page" : undefined}
      aria-label={charCatName}
      title={charCatName}
      onclick={() => onnavigate({ kind: "home" })}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 20v-1a6 5 0 0 1 12 0v1M10 11a4 4 0 1 1 0-8 4 4 0 1 1 0 8M17 4c4 1 4 6 0 7m1 4q3 1 3 5" />
      </svg>
      <span>{charCatName}</span>
    </button>

    <button
      type="button"
      class="lm-navitem lm-favorites-link"
      class:lm-active={favoritesActive}
      aria-current={favoritesActive ? "page" : undefined}
      aria-label={`我的收藏 ${favCount} 位角色`}
      title="我的收藏"
      onclick={() => onnavigate({ kind: "favorites" })}
    >
      <IconHeart />
      <span>我的收藏</span>
      <small>{favCount}</small>
    </button>

    <div class="lm-navlabel"><span>资源分类</span></div>
    {#each fixedTypes as c (c.id)}
      <button
        type="button"
        class="lm-navitem"
        class:lm-active={isCategoryActive(c.id)}
        aria-current={isCategoryActive(c.id) ? "page" : undefined}
        aria-label={c.mod_count > 0 ? `${c.name} ${c.mod_count} 个 Mod` : c.name}
        title={c.name}
        onclick={() => onnavigate({ kind: "type", id: c.id, name: c.name })}
      >
        {#if c.kind === "lightcone"}
          <IconSparkles />
        {:else if c.kind === "weapon"}
          <IconSword />
        {:else if c.kind === "glider"}
          <IconWings />
        {:else if c.kind === "portrait"}
          <IconLayers />
        {:else if c.kind === "scene"}
          <IconTag />
        {:else if c.kind === "npc"}
          <IconUser />
        {:else}
          <IconPackage />
        {/if}
        <span>{c.name}</span>
        {#if c.mod_count > 0}<small>{c.mod_count}</small>{/if}
      </button>
    {/each}

    <div class="lm-navlabel">
      <span>自定义</span>
      <button
        type="button"
        class="lm-icon"
        aria-label="新建分类"
        title={gameRunning ? "新建分类 · 游戏运行中，退出后可操作" : "新建分类"}
        disabled={gameRunning || !onnewcategory}
        onclick={() => onnewcategory?.()}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </div>
    {#each customTypes as c (c.id)}
      <button
        type="button"
        class="lm-navitem"
        class:lm-active={isCategoryActive(c.id)}
        aria-current={isCategoryActive(c.id) ? "page" : undefined}
        aria-label={c.mod_count > 0 ? `${c.name} ${c.mod_count} 个 Mod` : c.name}
        title={oncategorymenu ? `${c.name} · 右键可改名、排序或删除` : c.name}
        onclick={() => onnavigate({ kind: "type", id: c.id, name: c.name })}
        oncontextmenu={(e) => {
          e.preventDefault();
          oncategorymenu?.(c, e.clientX, e.clientY);
        }}
        onkeydown={(e) => {
          if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
          e.preventDefault();
          e.stopPropagation();
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          oncategorymenu?.(c, r.left + r.width / 2, r.bottom);
        }}
      >
        <IconFolder />
        <span>{c.name}</span>
        {#if c.mod_count > 0}<small>{c.mod_count}</small>{/if}
      </button>
    {/each}
  </div>

  <div class="lm-navfoot">
    {#if onmanage}
      <button type="button" class="lm-navitem" aria-label="仓库管理" title="仓库管理" onclick={onmanage}>
        <IconFolder />
        <span>仓库管理</span>
      </button>
    {/if}
    <button
      type="button"
      class="lm-navitem"
      class:lm-active={showDiagnostics && !showSettings}
      aria-current={showDiagnostics && !showSettings ? "page" : undefined}
      aria-label={resourceOnly ? "仓库状态" : "诊断中心"}
      title={resourceOnly ? "仓库状态" : "诊断中心"}
      onclick={() => onopendiagnostics?.()}
    >
      <IconShieldCheck />
      <span>{resourceOnly ? "仓库状态" : "诊断中心"}</span>
    </button>
    <button
      type="button"
      class="lm-navitem"
      class:lm-active={showSettings}
      aria-current={showSettings ? "page" : undefined}
      aria-label="设置"
      title="设置"
      onclick={() => onopensettings?.()}
    >
      <IconSettings />
      <span>设置</span>
    </button>
  </div>

  <div class="lm-launcher">
    <div class="lm-launch-sky" aria-hidden="true"></div>
    <b>{gameName}</b>
    {#if resourceOnly}
      <small class="lm-mode">仅管理资源</small>
      <button type="button" class="lm-outline" aria-label="切换游戏" title="切换游戏" onclick={onprofiles}>
        <IconLayers /><span>切换游戏</span>
      </button>
    {:else}
    <button
      type="button"
      class="lm-mode"
      bind:this={modeButton}
      aria-haspopup="menu"
      aria-expanded={menuOpen && menuAnchor === modeButton}
      aria-label={`${modeLabel} · 启动与模式`}
      title="启动与模式"
      onclick={openMenu}
    >
      {modeLabel}<IconChevronDown />
    </button>
    <div class="lm-pair">
      <button
        type="button"
        class="lm-start"
        class:lm-running={gameRunning}
        aria-label={gameRunning ? "游戏运行中" : launchBusy ? launchStage || "启动中…" : "模组启动"}
        disabled={gameRunning || launchBusy}
        aria-busy={launchBusy}
        title={gameRunning ? "游戏运行中" : "自动启动 3DMigoto 注入引擎并拉起游戏"}
        onclick={() => onlaunch?.()}
      >
        {#if gameRunning}
          <IconPower />
        {:else}
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 7 5.2Z" />
          </svg>
        {/if}
        <span>{gameRunning ? "游戏运行中" : launchBusy ? launchStage || "启动中…" : "模组启动"}</span>
      </button>
      <button
        type="button"
        class="lm-caret"
        aria-label="启动选项"
        title="启动选项"
        aria-haspopup="menu"
        aria-expanded={menuOpen && menuAnchor !== modeButton}
        onclick={openMenu}
      >
        <IconChevronDown />
      </button>
    </div>
    {/if}
  </div>
</aside>

{#if menuOpen}
  <MenuPopover
    anchor={menuAnchor}
    options={launchOptions}
    label="启动与模式"
    onclose={() => {
      menuOpen = false;
      menuAnchor?.focus({ preventScroll: true });
    }}
  />
{/if}
