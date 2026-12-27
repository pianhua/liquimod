<script lang="ts">
  import {
    api,
    filterCharacters,
    sortCharacters,
    type CharacterSummary,
    type CharacterSortOption,
  } from "$lib/api";
  import CharacterCard from "$lib/components/CharacterCard.svelte";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import MenuPopover, { type MenuOption } from "$lib/components/MenuPopover.svelte";
  import PresetMenu from "$lib/components/PresetMenu.svelte";
  import { elementsForGame } from "$lib/elements";

  let {
    characters,
    query,
    game = "hsr",
    sort = $bindable("default" as CharacterSortOption),
    warnMultipleEnabled = true,
    viewId = "home",
    filterMemory = new Map(),
    favoritesOnly = false,
    title = "角色库",
    emptyTitle = undefined,
    emptyDescription = undefined,
    gameRunning = false,
    onimport,
    onapplied,
    onselect,
    onmenu,
    ontogglefavorite,
    onbrowsehome,
  }: {
    characters: CharacterSummary[];
    query: string;
    /** 当前游戏：决定元素筛选列表 */
    game?: "hsr" | "genshin";
    sort?: CharacterSortOption;
    warnMultipleEnabled?: boolean;
    /** 视图标识：元素筛选与「仅看有 Mod」按视图分别记忆（仅本次会话） */
    viewId?: string;
    filterMemory?: Map<string, { element: string; owned: boolean }>;
    favoritesOnly?: boolean;
    title?: string;
    emptyTitle?: string;
    emptyDescription?: string;
    gameRunning?: boolean;
    onimport?: (e: MouseEvent) => void;
    onapplied?: () => void;
    onselect: (c: CharacterSummary) => void;
    onmenu?: (e: MouseEvent, c: CharacterSummary) => void;
    ontogglefavorite?: (c: CharacterSummary) => void;
    onbrowsehome?: () => void;
  } = $props();

  let selectedElement = $state("all");
  let ownedOnly = $state(false);
  const elements = $derived(elementsForGame(game));

  $effect(() => {
    const saved = filterMemory.get(viewId);
    selectedElement = saved?.element ?? "all";
    ownedOnly = saved?.owned ?? false;
  });

  function setFilters(element: string, owned: boolean) {
    selectedElement = element;
    ownedOnly = owned;
    filterMemory.set(viewId, { element, owned });
  }

  const sortOptions: { value: CharacterSortOption; label: string }[] = [
    { value: "default", label: "默认排序" },
    { value: "name", label: "名称 A–Z" },
    { value: "mods", label: "Mod 数量" },
    { value: "enabled", label: "已启用优先" },
    { value: "rarity", label: "星级稀有度" },
  ];

  // 标题统计与卡片共用同一份派生列表
  const rows = $derived.by(() => {
    let list = characters;
    if (favoritesOnly) list = list.filter((c) => c.is_favorite);
    if (ownedOnly) list = list.filter((c) => c.total > 0);
    return sortCharacters(filterCharacters(list, query, selectedElement), sort);
  });

  const modTotal = $derived(rows.reduce((n, c) => n + c.total, 0));
  const hasAnyFavorite = $derived(characters.some((c) => c.is_favorite));
  const noFavorites = $derived(favoritesOnly && !hasAnyFavorite);
  const sortLabel = $derived(sortOptions.find((o) => o.value === sort)?.label ?? "默认排序");

  let sortAnchor = $state<HTMLElement | null>(null);
  let sortOpen = $state(false);

  const sortMenu = $derived.by(
    (): MenuOption[] =>
      sortOptions.map((o) => ({
        id: o.value,
        label: o.label,
        chosen: o.value === sort,
        action: () => (sort = o.value),
      })),
  );

  function resetFilters() {
    setFilters("all", false);
  }

  async function handleToggleFavorite(c: CharacterSummary) {
    try {
      const next = await api.toggleFavoriteCharacter(c.internal_name);
      c.is_favorite = next;
      ontogglefavorite?.(c);
    } catch {}
  }

  function openSortMenu(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    if (sortOpen && sortAnchor === el) {
      sortOpen = false;
      return;
    }
    sortAnchor = el;
    sortOpen = true;
  }
</script>

<PageHeading title={favoritesOnly ? "我的收藏" : title}>
  {#snippet meta()}
    <span>{rows.length} 位 · {modTotal} 个 Mod</span>
  {/snippet}
  {#snippet actions()}
    <PresetMenu onapplied={onapplied ?? (() => {})} applyDisabled={gameRunning} />
    <button
      type="button"
      class="lm-plain lm-sort"
      aria-haspopup="menu"
      aria-expanded={sortOpen}
      aria-label="排序"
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
    <span class="lm-vline" aria-hidden="true"></span>
    <button
      type="button"
      class="lm-primary"
      disabled={!onimport || gameRunning}
      aria-haspopup="menu"
      title={gameRunning ? "导入 Mod · 游戏运行中，退出后可操作" : "导入 Mod"}
      onclick={(e) => onimport?.(e)}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14" />
      </svg>
      导入 Mod
    </button>
  {/snippet}
</PageHeading>

<div class="lm-filters">
  <div class="lm-elements" role="group" aria-label="元素筛选">
    {#each elements as el (el.id)}
      <button
        type="button"
        class="lm-el"
        aria-pressed={selectedElement === el.id}
        onclick={() => setFilters(el.id, ownedOnly)}
      >
        {#if el.path}
          <svg class="lm-element" style="--lm-color: {el.color}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={el.path} />
          </svg>
        {/if}
        {el.label}
      </button>
    {/each}
  </div>
  <button
    type="button"
    class="lm-check"
    aria-pressed={ownedOnly}
    onclick={() => setFilters(selectedElement, !ownedOnly)}
  >
    <i aria-hidden="true">
      {#if ownedOnly}
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="m5 12 5 5 9-10" />
        </svg>
      {/if}
    </i>
    仅看有 Mod
  </button>
</div>

<div class="lm-scroll lm-library">
  {#if rows.length}
    <div class="lm-grid">
      {#each rows as c (c.internal_name)}
        <CharacterCard
          character={c}
          {game}
          {warnMultipleEnabled}
          onclick={() => onselect(c)}
          {onmenu}
          ontogglefavorite={() => handleToggleFavorite(c)}
        />
      {/each}
    </div>
  {:else if noFavorites}
    <EmptyState title="还没有收藏" description="点击角色卡片上的心形图标，收藏常用角色。">
      <button type="button" class="lm-outline" onclick={() => onbrowsehome?.()}>浏览角色库</button>
    </EmptyState>
  {:else if emptyTitle && characters.length === 0}
    <EmptyState variant="lian" title={emptyTitle} description={emptyDescription ?? ""} />
  {:else}
    <EmptyState variant="lookup" title="没有匹配的角色" description="试试其他角色名或清除筛选。">
      <button type="button" class="lm-outline" onclick={resetFilters}>清除筛选</button>
    </EmptyState>
  {/if}
</div>

{#if sortOpen}
  <MenuPopover
    anchor={sortAnchor}
    options={sortMenu}
    label="排序"
    onclose={() => {
      sortOpen = false;
      sortAnchor?.focus({ preventScroll: true });
    }}
  />
{/if}
