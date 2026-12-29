<script lang="ts">
  import { currentTags } from "$lib/tagStore.svelte";
  import { IconTag } from "./icons";

  let { id, compact = false }: { id: number; compact?: boolean } = $props();
  const store = currentTags();
  const tags = $derived(store?.byMod.get(id));
  const limit = $derived(compact ? 1 : 2);
</script>

{#if tags?.length}
  <span class="tag-line" class:compact title={tags.map((tag) => tag.name).join("、")}>
    <IconTag size={13} duotone={false} />
    <span>{tags.slice(0, limit).map((tag) => tag.name).join(" · ")}</span>
    {#if tags.length > limit}<span>+{tags.length - limit}</span>{/if}
  </span>
{/if}

<style>
  .tag-line {
    min-width: 0; display: inline-flex; align-items: center; gap: 5px;
    font-size: 12px; line-height: 16px; white-space: nowrap; color: var(--lm-sub);
  }
  .tag-line > span:first-of-type { overflow: hidden; text-overflow: ellipsis; }
  .tag-line:not(.compact) {
    margin-left: 10px; border-left: 1px solid var(--lm-border); padding-left: 10px;
  }
</style>
