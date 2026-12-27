<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    meta,
    back,
    avatar,
    actions,
  }: {
    title: string;
    meta?: Snippet;
    back?: () => void;
    avatar?: Snippet;
    actions?: Snippet;
  } = $props();
</script>

<div class="lm-heading">
  {#if back}
    <button type="button" class="lm-icon lm-return" onclick={back} aria-label="返回" title="返回">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M20 12H4m7-7-7 7 7 7" />
      </svg>
    </button>
  {/if}
  {#if avatar}{@render avatar()}{/if}
  <h1>{title}</h1>
  {#if meta}<span class="lm-meta">{@render meta()}</span>{/if}
  <div class="lm-actions">{@render actions?.()}</div>
</div>
