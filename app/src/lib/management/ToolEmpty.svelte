<script lang="ts">
  import ToolIcon from "./ToolIcon.svelte";
  import type { Section } from "./store.svelte";

  let { section, title, hint }: { section: Section; title: string; hint?: string } = $props();
</script>

<div class="tool-empty">
  <span aria-hidden="true"><ToolIcon {section} size={26} /></span>
  <h3>{title}</h3>
  {#if hint}<p>{hint}</p>{/if}
</div>

<style>
  .tool-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 24px 12px;
    gap: 6px;
  }
  .tool-empty:only-child { min-height: 85%; }
  :global(.mg-head) + .tool-empty:last-child { min-height: calc(85% - 36px); }
  span {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    border-radius: var(--lm-card-radius);
    background: var(--lm-selected);
    color: var(--lm-accent);
    margin-bottom: 6px;
  }
  span :global(svg) { width: 26px; height: 26px; }
  h3 { font-size: 16px; }
  p { max-width: 35em; }
</style>
