<script lang="ts">
  import { currentTags } from "$lib/tagStore.svelte";
  import { emptyConditions, toggleId, type ModConditions } from "$lib/tags";
  import { IconClose } from "./icons";

  let { conditions = $bindable(), onclear, onmore, onempty }: {
    conditions: ModConditions;
    onclear: () => void;
    onmore: () => void;
    onempty: () => void;
  } = $props();
  let width = $state(0);
  const capacity = $derived(Math.max(2, Math.floor((width - 110) / 88)));
  const store = currentTags();
  const chips = $derived.by(() => {
    const result: { label: string; remove: () => void }[] = [];
    for (const key of ["collection", "outfit"] as const) {
      const filter = conditions[key];
      if (filter) result.push({
        label: (key === "collection" ? "合集 · " : "外观 · ") + filter.name,
        remove: () => conditions = { ...conditions, [key]: undefined },
      });
    }
    if (conditions.source !== "all") result.push({
      label: conditions.source === "external" ? "外部" : "托管",
      remove: () => conditions = { ...conditions, source: "all" },
    });
    if (conditions.favorite) result.push({ label: "仅看喜爱", remove: () => conditions = { ...conditions, favorite: false } });
    if (conditions.untagged) result.push({ label: "无标签", remove: () => conditions = { ...conditions, untagged: false } });
    for (const id of conditions.tagIds) {
      const tag = store?.tags.find((tag) => tag.id === id);
      if (tag) result.push({
        label: tag.name,
        remove: () => conditions = { ...conditions, tagIds: toggleId(conditions.tagIds, id) },
      });
    }
    return result;
  });
</script>

{#if chips.length}
  <div class="active-filters" role="group" aria-label="生效中的筛选" bind:clientWidth={width}>
    <div class="chips">
      {#each chips.slice(0, capacity) as chip, i}
        {#if i === chips.length - conditions.tagIds.length && conditions.tagIds.length > 1 && width >= 340}
          <span class="match">{conditions.match === "all" ? "全部满足" : "满足任一"}</span>
        {/if}
        <button type="button" class="chip" aria-label={"移除筛选 " + chip.label} title={chip.label}
          onclick={() => { chip.remove(); if (!chips.length) onempty(); }}>
          <span>{chip.label}</span><IconClose size={13} />
        </button>
      {/each}
      {#if chips.length > capacity}
        <button type="button" class="more" aria-label={"+" + (chips.length - capacity) + "，查看全部筛选条件"}
          title={chips.slice(capacity).map((chip) => chip.label).join("、")} onclick={onmore}>+{chips.length - capacity}</button>
      {/if}
    </div>
    <button type="button" class="clear" onclick={() => { conditions = emptyConditions(); onclear(); onempty(); }}>
      清空筛选
    </button>
  </div>
{/if}

<style>
  .active-filters { display: flex; align-items: center; flex: none; gap: 12px; min-width: 0; font-size: 12px; }
  .chips { display: flex; align-items: center; min-width: 0; gap: 6px; padding-block: 4px; }
  .match { color: var(--lm-sub); margin-right: 2px; white-space: nowrap; }
  .chips button {
    background: var(--lm-selected); color: var(--lm-accent); height: 26px; max-width: 142px;
    border-radius: var(--lm-pill); gap: 5px; padding: 0 8px 0 10px;
  }
  .chips .chip { min-width: 52px; }
  .chips .more { flex: none; padding-inline: 8px; font-variant-numeric: tabular-nums; }
  .chips :global(svg) { width: 13px; height: 13px; }
  .chips button span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chips button:hover { box-shadow: inset 0 0 0 1px var(--lm-accent); }
  .chips button:focus-visible { outline-offset: -2px; }
  .clear { margin-left: auto; flex: none; color: var(--lm-sub); height: 30px; }
  .clear:hover { color: var(--lm-accent); }
</style>
