<script lang="ts">
  import type { Snippet } from "svelte";
  import type { GameId } from "$lib/games";
  import {
    filterCharacters,
    sortCharacters,
    type CharacterSummary,
    type CharacterSortOption,
  } from "$lib/api";
  import CharacterCard from "$lib/components/CharacterCard.svelte";
  import LibraryToolbar from "$lib/components/LibraryToolbar.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import { elementsForGame } from "$lib/elements";
  import { cardNavigation } from "$lib/gridNavigation";

  let {
    characters,
    query = $bindable(),
    compact = $bindable(false),
    game = "hsr",
    sort = $bindable("default" as CharacterSortOption),
    warnMultipleEnabled = true,
    viewId = "home",
    filterMemory = new Map(),
    favoritesOnly = false,
    title = "角色库",
    emptyTitle = undefined,
    emptyDescription = undefined,
    notice,
    gameRunning = false,
    onimport,
    onapplied,
    onselect,
    onmenu,
    pendingFavorites,
    ontogglefavorite,
    onbrowsehome,
  }: {
    characters: CharacterSummary[];
    query: string;
    compact?: boolean;
    /** 当前游戏：决定元素筛选列表 */
    game?: GameId;
    sort?: CharacterSortOption;
    warnMultipleEnabled?: boolean;
    /** 视图标识：元素筛选与「仅看有 Mod」按视图分别记忆（仅本次会话） */
    viewId?: string;
    filterMemory?: Map<string, { element: string; owned: boolean }>;
    favoritesOnly?: boolean;
    title?: string;
    emptyTitle?: string;
    emptyDescription?: string;
    notice?: Snippet;
    gameRunning?: boolean;
    onimport?: (e: MouseEvent) => void;
    onapplied?: () => void;
    onselect: (c: CharacterSummary) => void;
    onmenu?: (e: MouseEvent, c: CharacterSummary) => void;
    pendingFavorites?: ReadonlySet<string>;
    ontogglefavorite?: (c: CharacterSummary) => void | Promise<void>;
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

  // 标题统计与卡片共用同一份派生列表
  const rows = $derived.by(() => {
    let list = characters;
    if (favoritesOnly) list = list.filter((c) => c.is_favorite);
    if (ownedOnly) list = list.filter((c) => c.total > 0);
    return sortCharacters(filterCharacters(list, query, selectedElement), sort);
  });

  const hasAnyFavorite = $derived(characters.some((c) => c.is_favorite));
  // 尚未同步图鉴时用紧凑的文字卡片，避免生成整屏空白封面。
  const textCards = $derived((game === "zzz" || game === "wuwa") && !characters.some((entry) => entry.image));
  const noFavorites = $derived(favoritesOnly && !hasAnyFavorite);

  function resetFilters() {
    query = "";
    setFilters("all", false);
  }

</script>

<LibraryToolbar
  title={favoritesOnly ? "我的收藏" : title}
  {rows}
  unit="位"
  bind:sort
  bind:compact
  filters={elements}
  filterLabel="元素筛选"
  selected={selectedElement}
  {ownedOnly}
  onfilter={setFilters}
  {notice}
  {gameRunning}
  {onimport}
  {onapplied}
/>

<div class="lm-scroll lm-library">
  {#if rows.length}
    <div class="lm-grid" class:lm-catalog={textCards} class:lm-grid-compact={compact} use:cardNavigation>
      {#each rows as c (c.internal_name)}
        <CharacterCard
          character={c}
          {textCards}
          {game}
          {warnMultipleEnabled}
          onclick={() => onselect(c)}
          {onmenu}
          favoritePending={pendingFavorites?.has(c.internal_name)}
          {ontogglefavorite}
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
