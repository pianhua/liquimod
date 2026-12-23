<script lang="ts">
  import type { Snippet } from "svelte";
  import lian from "$lib/assets/brand/lian.png?url";
  import lookup from "$lib/assets/brand/lookup.png?url";

  let {
    title,
    description = "",
    variant = "lian",
    children,
  }: {
    title: string;
    description?: string;
    /** lian = 尚未导入/收藏为空；lookup = 筛选无匹配 */
    variant?: "lian" | "lookup";
    children?: Snippet;
  } = $props();

  const src = $derived(variant === "lookup" ? lookup : lian);
</script>

<div class="lm-empty">
  <img alt="" class="lm-lian" src={src} draggable="false" />
  <h2>{title}</h2>
  {#if description}<p>{description}</p>{/if}
  {#if children}{@render children()}{/if}
</div>
