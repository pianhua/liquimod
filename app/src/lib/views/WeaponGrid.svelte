<script lang="ts">
  import {
    filterWeapons,
    sortWeapons,
    type CharacterSortOption,
    type WeaponSummary,
  } from "$lib/api";
  import { WEAPON_TYPES } from "$lib/elements";
  import WeaponCard from "$lib/components/WeaponCard.svelte";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import EmptyState from "$lib/components/EmptyState.svelte";
  import MenuPopover, { type MenuOption } from "$lib/components/MenuPopover.svelte";
  import PresetMenu from "$lib/components/PresetMenu.svelte";

  let {
    weapons,
    query,
    sort = $bindable("default" as CharacterSortOption),
    warnMultipleEnabled = true,
    viewId = "weapons",
    filterMemory = new Map<string, { type: string; owned: boolean }>(),
    title = "武器图鉴",
    emptyTitle = undefined,
    emptyDescription = undefined,
    gameRunning = false,
    onimport,
    onapplied,
    onselect,
  }: {
    weapons: WeaponSummary[];
    query: string;
    sort?: CharacterSortOption;
    warnMultipleEnabled?: boolean;
    viewId?: string;
    filterMemory?: Map<string, { type: string; owned: boolean }>;
    title?: string;
    emptyTitle?: string;
    emptyDescription?: string;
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

  const sortOptions: { value: CharacterSortOption; label: string }[] = [
    { value: "default", label: "默认排序" },
    { value: "name", label: "名称 A–Z" },
    { value: "mods", label: "Mod 数量" },
    { value: "enabled", label: "已启用优先" },
    { value: "rarity", label: "星级稀有度" },
  ];

  const rows = $derived.by(() => {
    let list = weapons;
    if (ownedOnly) list = list.filter((w) => w.total > 0);
    return sortWeapons(filterWeapons(list, query, selectedType), sort);
  });

  const modTotal = $derived(rows.reduce((n, w) => n + w.total, 0));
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

<PageHeading title={title}>
  {#snippet meta()}
    <span>{rows.length} 件 · {modTotal} 个 Mod</span>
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
  <div class="lm-elements" role="group" aria-label="武器类型筛选">
    <button
      type="button"
      class="lm-el"
      aria-pressed={selectedType === "all"}
      onclick={() => setFilters("all", ownedOnly)}
    >全部</button>
    {#each WEAPON_TYPES as t (t.id)}
      <button
        type="button"
        class="lm-el"
        aria-pressed={selectedType === t.id}
        onclick={() => setFilters(t.id, ownedOnly)}
      >{t.label}</button>
    {/each}
  </div>
  <button
    type="button"
    class="lm-check"
    aria-pressed={ownedOnly}
    onclick={() => setFilters(selectedType, !ownedOnly)}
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
