<script lang="ts">
  import { currentLibrary } from "$lib/libraryContext";
  const library = currentLibrary();
  import type { ModDto } from "$lib/api";
  import { sortMods, type EnabledFilter, type ModSort } from "$lib/view";
  import EnabledFilterChips from "./EnabledFilterChips.svelte";
  import TagFilter from "./TagFilter.svelte";
  import ActiveFilters from "./ActiveFilters.svelte";
  import { emptyConditions, type ModConditions } from "$lib/tags";

  let {
    mods,
    shown,
    sort,
    query = $bindable(""),
    enabledFilter = $bindable("all"),
    conditions = $bindable(emptyConditions()),
    onedittags,
    selectedId,
    disabled = false,
    onlocate,
  }: {
    mods: ModDto[];
    shown: ModDto[];
    sort: ModSort;
    query: string;
    enabledFilter: EnabledFilter;
    conditions?: ModConditions;
    onedittags?: () => void;
    selectedId?: number | null;
    disabled?: boolean;
    onlocate: (id: number) => void;
  } = $props();

  const shownEnabled = $derived(shown.filter((mod) => mod.enabled));
  let filterMenu: ReturnType<typeof TagFilter>;
  const hiddenEnabledCount = $derived(mods.filter((mod) => mod.enabled).length - shownEnabled.length);
  let last = $state.raw<{ id: number; sort: ModSort; query: string; filter: EnabledFilter; conditions: ModConditions }>();
  const locatedIndex = $derived.by(() => {
    if (!last || last.sort !== sort || last.query !== query || last.filter !== enabledFilter || last.conditions !== conditions) return -1;
    if (selectedId !== undefined && last.id !== selectedId) return -1;
    return shownEnabled.findIndex((mod) => mod.id === last?.id);
  });

  function locateEnabled(includeHidden = false) {
    if (disabled) return;
    let target: ModDto | undefined;
    if (includeHidden) {
      const visible = new Set(shownEnabled.map((mod) => mod.id));
      target = sortMods(mods, sort).find((mod) => mod.enabled && !visible.has(mod.id));
      if (target) {
        query = "";
        enabledFilter = "all";
        conditions = emptyConditions();
      }
    } else if (shownEnabled.length) {
      target = shownEnabled[(locatedIndex + 1) % shownEnabled.length];
    }
    if (!target) return;
    last = { id: target.id, sort, query, filter: enabledFilter, conditions };
    onlocate(target.id);
  }
</script>

<div class="lm-filters lm-mod-filters">
  {#if !library?.resourceOnly}<EnabledFilterChips bind:value={enabledFilter} />{/if}
  <TagFilter bind:this={filterMenu} {mods} bind:conditions matched={shown.length} {disabled} {onedittags} />
  <div class="lm-mod-navigation">
    <small>{shown.length === mods.length ? `共 ${mods.length} 项` : `${shown.length} / ${mods.length}`}</small>
    {#if shownEnabled.length}
      {@const cycling = locatedIndex >= 0 && shownEnabled.length > 1}
      <button
        class="lm-locate"
        type="button"
        {disabled}
        aria-label={cycling
          ? `${locatedIndex + 1}/${shownEnabled.length} 下一项，定位下一个已启用 Mod`
          : "定位已启用 Mod"}
        title={cycling
          ? `按当前顺序定位下一个已启用 Mod（${locatedIndex + 1} / ${shownEnabled.length}）`
          : `定位当前列表中的已启用 Mod（${shownEnabled.length} 个）`}
        onclick={() => locateEnabled()}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="7.5" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
          <path d="M12 2v4m0 12v4M2 12h4m12 0h4" />
        </svg>
        {#if cycling}<b>{locatedIndex + 1}/{shownEnabled.length}</b>{/if}
        <span>{cycling ? "下一项" : "定位已启用"}</span>
      </button>
    {/if}
    {#if hiddenEnabledCount}
      <button
        class="lm-reveal-enabled"
        type="button"
        {disabled}
        aria-label={`筛选外 ${hiddenEnabledCount} 项已启用，清除筛选并定位`}
        title={`有 ${hiddenEnabledCount} 个已启用 Mod 不在当前结果中，点击清除筛选并定位`}
        onclick={() => locateEnabled(true)}
      >
        <span class="reveal-full">筛选外 {hiddenEnabledCount} 项已启用</span>
        <span class="reveal-short">{hiddenEnabledCount} 项已启用</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>
    {/if}
  </div>
</div>
<div class="summary">
  <ActiveFilters bind:conditions onmore={() => filterMenu.toggle()} onempty={() => filterMenu.focusTrigger()}
    onclear={() => { query = ""; enabledFilter = "all"; }} />
</div>

<style>
  .summary { margin: 0 var(--lm-edge); flex: none; }
  .summary:not(:empty) { padding-top: calc(var(--lm-gutter) - 4px); }
</style>
