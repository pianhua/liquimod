<script lang="ts">
  import type { Snippet } from "svelte";
  import {
    filterWeapons,
    sortWeapons,
    type CharacterSortOption,
    type WeaponSummary,
  } from "$lib/api";
  import { WEAPON_TYPES } from "$lib/elements";
  import { cardNavigation } from "$lib/gridNavigation";
  import WeaponCard from "$lib/components/WeaponCard.svelte";
  import LibraryToolbar from "$lib/components/LibraryToolbar.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";

  let {
    weapons,
    query = $bindable(),
    compact = $bindable(false),
    sort = $bindable("default" as CharacterSortOption),
    warnMultipleEnabled = true,
    viewId = "weapons",
    filterMemory = new Map<string, { type: string; owned: boolean }>(),
    title = "武器图鉴",
    emptyTitle = undefined,
    emptyDescription = undefined,
    notice,
    gameRunning = false,
    onimport,
    onapplied,
    onselect,
  }: {
    weapons: WeaponSummary[];
    query: string;
    compact?: boolean;
    sort?: CharacterSortOption;
    warnMultipleEnabled?: boolean;
    viewId?: string;
    filterMemory?: Map<string, { type: string; owned: boolean }>;
    title?: string;
    emptyTitle?: string;
    emptyDescription?: string;
    notice?: Snippet;
    gameRunning?: boolean;
    onimport?: (e: MouseEvent) => void;
    onapplied?: () => void;
    onselect: (w: WeaponSummary) => void;
  } = $props();

  let selectedType = $state("all");
  let ownedOnly = $state(false);

  $effect(() => {
    const saved = filterMemory.get(viewId);
    selectedType = saved?.type ?? "all";
    ownedOnly = saved?.owned ?? false;
  });

  function setFilters(type: string, owned: boolean) {
    selectedType = type;
    ownedOnly = owned;
    filterMemory.set(viewId, { type, owned });
  }

  const rows = $derived.by(() => {
    let list = weapons;
    if (ownedOnly) list = list.filter((w) => w.total > 0);
    return sortWeapons(filterWeapons(list, query, selectedType), sort);
  });

  const types = [{ id: "all", label: "全部" }, ...WEAPON_TYPES];

  function resetFilters() {
    query = "";
    setFilters("all", false);
  }
</script>

<LibraryToolbar
  {title}
  {rows}
  unit="件"
  bind:sort
  bind:compact
  filters={types}
  filterLabel="武器类型筛选"
  selected={selectedType}
  {ownedOnly}
  onfilter={setFilters}
  {notice}
  {gameRunning}
  {onimport}
  {onapplied}
/>

<div class="lm-scroll lm-library">
  {#if rows.length}
    <div class="lm-grid" class:lm-grid-compact={compact} use:cardNavigation>
      {#each rows as w (w.internal_name)}
        <WeaponCard weapon={w} {warnMultipleEnabled} onclick={() => onselect(w)} />
      {/each}
    </div>
  {:else if emptyTitle && weapons.length === 0}
    <EmptyState variant="lian" title={emptyTitle} description={emptyDescription ?? ""} />
  {:else}
    <EmptyState variant="lookup" title="没有匹配的武器" description="试试其他武器名或清除筛选。">
      <button type="button" class="lm-outline" onclick={resetFilters}>清除筛选</button>
    </EmptyState>
  {/if}
</div>
