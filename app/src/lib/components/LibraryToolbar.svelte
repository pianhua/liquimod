<script lang="ts">
  import type { Snippet } from "svelte";
  import { changeAppearance } from "$lib/glassMotion";
  import { currentLibrary } from "$lib/libraryContext";
  const library = currentLibrary();
  import type { CharacterSortOption } from "$lib/api";
  import { IconChevronDown, IconGrid, IconList, IconSort } from "$lib/components/icons";
  import PageHeading from "./PageHeading.svelte";
  import MenuPopover, { type MenuOption } from "./MenuPopover.svelte";
  import PresetMenu from "./PresetMenu.svelte";

  let {
    title,
    rows,
    unit,
    sort = $bindable("default" as CharacterSortOption),
    compact = $bindable(false),
    filters,
    filterLabel,
    selected,
    ownedOnly,
    onfilter,
    notice,
    gameRunning,
    onimport,
    onapplied,
  }: {
    title: string;
    rows: readonly { total: number; enabled: number }[];
    unit: "位" | "件";
    sort?: CharacterSortOption;
    compact?: boolean;
    filters: readonly { id: string; label: string; color?: string; path?: string }[];
    filterLabel: string;
    selected: string;
    ownedOnly: boolean;
    onfilter: (filter: string, owned: boolean) => void;
    notice?: Snippet;
    gameRunning: boolean;
    onimport?: (e: MouseEvent) => void;
    onapplied?: () => void;
  } = $props();

  const sortOptions: { value: CharacterSortOption; label: string }[] = [
    { value: "default", label: "默认排序" },
    { value: "name", label: "名称 A–Z" },
    { value: "mods", label: "Mod 数量" },
    { value: "enabled", label: "已启用优先" },
    { value: "rarity", label: "星级稀有度" },
  ];
  const modTotal = $derived(rows.reduce((n, row) => n + row.total, 0));
  const enabledTotal = $derived(rows.reduce((n, row) => n + row.enabled, 0));
  const sortLabel = $derived(sortOptions.find((o) => o.value === sort)?.label ?? "默认排序");

  let layoutRequest = 0;
  function setCompact(next: boolean) {
    const request = ++layoutRequest;
    if (next === compact) return;
    void changeAppearance(() => {
      if (request === layoutRequest) compact = next;
    }, "library");
  }

  let sortAnchor = $state<HTMLButtonElement>();
  let sortOpen = $state(false);
  const sortMenu = $derived.by((): MenuOption[] =>
    sortOptions.filter((o) => !library?.resourceOnly || !["enabled", "rarity"].includes(o.value)).map((o) => ({
      id: o.value,
      label: o.label,
      chosen: o.value === sort,
      action: () => (sort = o.value),
    })),
  );
</script>

<PageHeading {title}>
  {#snippet meta()}
    <span>{rows.length} {unit} · {modTotal} 个 Mod</span>
    {#if !library?.resourceOnly}
      <span class="lm-library-enabled" class:lm-idle={enabledTotal === 0}>{enabledTotal} 已启用</span>
    {/if}
  {/snippet}
  {#snippet actions()}
    <div class="lm-collection-tools">
      <PresetMenu onapplied={onapplied ?? (() => {})} applyDisabled={gameRunning} />
      <button
        bind:this={sortAnchor}
        type="button"
        class="lm-plain lm-sort"
        aria-haspopup="menu"
        aria-expanded={sortOpen}
        aria-label={`排序 · ${sortLabel}`}
        title={"排序 · " + sortLabel}
        onclick={() => (sortOpen = !sortOpen)}
      >
        <IconSort />
        <span>{sortLabel}</span>
        <IconChevronDown />
      </button>
    </div>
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
{@render notice?.()}

<div class="lm-filters lm-library-filters">
  <div class="lm-elements" role="group" aria-label={filterLabel}>
    {#each filters as filter (filter.id)}
      <button
        type="button"
        class="lm-el"
        aria-pressed={selected === filter.id}
        onclick={() => onfilter(filter.id, ownedOnly)}
      >
        {#if filter.path}
          <svg class="lm-element" style:color={filter.color} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={filter.path} />
          </svg>
        {/if}
        {filter.label}
      </button>
    {/each}
  </div>
  <button
    type="button"
    class="lm-check"
    aria-pressed={ownedOnly}
    onclick={() => onfilter(selected, !ownedOnly)}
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
  <div class="lm-segment" role="group" aria-label="图鉴布局">
    <button type="button" class="lm-icon" aria-label="卡片视图" title="卡片视图" aria-pressed={!compact} onclick={() => setCompact(false)}>
      <IconGrid />
    </button>
    <button type="button" class="lm-icon" aria-label="紧凑视图" title="紧凑视图" aria-pressed={compact} onclick={() => setCompact(true)}>
      <IconList />
    </button>
  </div>
</div>

{#if sortOpen && sortAnchor}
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
