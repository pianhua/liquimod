<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    title,
    library = false,
    meta,
    back,
    avatar,
    actions,
  }: {
    title: string;
    library?: boolean;
    meta?: Snippet;
    back?: () => void;
    avatar?: Snippet;
    actions?: Snippet;
  } = $props();
</script>

<div class="lm-heading" class:lm-library-heading={library}>
  {#if back}
    <button type="button" class="lm-icon lm-return" onclick={back} aria-label="返回" title="返回">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M20 12H4m7-7-7 7 7 7" />
      </svg>
    </button>
  {/if}
  {#if avatar}{@render avatar()}{/if}
  <div class="lm-heading-copy">
    <h1 {title}>{title}</h1>
    {#if meta}<span class="lm-meta">{@render meta()}</span>{/if}
  </div>
  <div class="lm-actions">{@render actions?.()}</div>
</div>
