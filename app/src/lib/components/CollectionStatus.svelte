<script lang="ts">
  import { IconAlertTriangle, IconRefresh } from "./icons";

  let {
    label,
    error,
    onretry,
    layout = "cards",
  }: {
    label: string;
    error: string;
    onretry: () => void;
    layout?: "cards" | "compact" | "rows" | "gallery";
  } = $props();
</script>

{#if error}
  <div class="read-error" role="alert">
    <IconAlertTriangle />
    <h2>{label}读取失败</h2>
    <p>{error}</p>
    <button type="button" class="lm-outline" onclick={onretry}><IconRefresh />重新加载</button>
  </div>
{:else}
  <div class="loading" role="status" aria-busy="true">
    <span class="sr-only">正在读取{label}</span>
    <div
      aria-hidden="true"
      class="placeholders"
      class:lm-grid={layout === "cards" || layout === "compact"}
      class:lm-grid-compact={layout === "compact"}
      class:lm-gallery={layout === "gallery"}
      class:rows={layout === "rows"}
    >
      {#each Array(12) as _}
        <div class="placeholder">
          <i></i>
          <span></span>
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .read-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    margin: clamp(20px, 6vh, 56px) auto;
    max-width: 560px;
    gap: 10px;
    overflow-wrap: anywhere;
  }
  .read-error > :global(svg) { width: 28px; height: 28px; color: var(--lm-warn); }
  .read-error p { max-height: 33vh; overflow: auto; }
  .loading {
    height: 100%;
    overflow: hidden;
    position: relative;
    animation: reveal .22s ease-out .14s both;
    mask-image: linear-gradient(black 55%, transparent);
  }
  .placeholders { opacity: .72; animation: pulse 1.6s ease-in-out infinite alternate; }
  .rows { display: grid; gap: 8px; }
  .placeholder {
    background: var(--lm-panel);
    border: 1px solid var(--lm-line);
    border-radius: 14px;
    padding: 10px;
    overflow: hidden;
  }
  .placeholder i, .placeholder span { display: block; background: var(--lm-hover); border-radius: 9px; }
  .placeholder i { aspect-ratio: 1; }
  .lm-grid:not(.lm-grid-compact) .placeholder { padding: 0; border: 0; background: none; }
  .lm-grid:not(.lm-grid-compact) i { border-radius: var(--lm-card-radius); }
  .lm-grid:not(.lm-grid-compact) span { margin: 14px 4px; }
  .lm-gallery i { aspect-ratio: 16 / 9; }
  .placeholder span { width: 53%; margin-block: 12px 4px; height: 12px; }
  :is(.lm-grid-compact, .rows) .placeholder { display: flex; align-items: center; gap: 12px; }
  :is(.lm-grid-compact, .rows) i { width: 50px; }
  :is(.lm-grid-compact, .rows) span { margin: 0; }
  @keyframes reveal { from { opacity: 0; } }
  @keyframes pulse { from { opacity: .58; } to { opacity: 1; } }
</style>
