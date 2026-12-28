<script lang="ts">
  import type { Snippet } from "svelte";
  import { IconAlertCircle, IconAlertTriangle, IconInfo } from "$lib/components/icons";

  let {
    tone = "info",
    title,
    detail,
    actions,
  }: {
    tone?: "info" | "warn" | "danger";
    title: string;
    detail?: string;
    actions?: Snippet;
  } = $props();
</script>

<div class="lm-notice lm-notice-{tone}" role={tone === "danger" ? "alert" : "status"}>
  <span class="lm-notice-icon" aria-hidden="true">
    {#if tone === "warn"}
      <IconAlertTriangle size={16} />
    {:else if tone === "danger"}
      <IconAlertCircle size={16} />
    {:else}
      <IconInfo size={16} />
    {/if}
  </span>
  <div class="lm-notice-body">
    <b>{title}</b>
    {#if detail}<span>{detail}</span>{/if}
  </div>
  {#if actions}
    <div class="lm-notice-actions">{@render actions()}</div>
  {/if}
</div>

<style>
  .lm-notice {
    --notice-tone: var(--lm-info);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
    border-radius: var(--lm-r);
    border: 1px solid color-mix(in srgb, var(--notice-tone) 24%, transparent);
    background: color-mix(in srgb, var(--notice-tone) 8%, transparent);
    color: var(--lm-text);
    font-size: 13px;
    min-width: 0;
  }
  .lm-notice-warn {
    --notice-tone: var(--lm-warn);
  }
  .lm-notice-danger {
    --notice-tone: var(--lm-bad);
  }
  :global(.lm-workarea > .lm-notices) .lm-notice {
    border-radius: 0;
    border-width: 0 0 1px;
    padding-inline: var(--lm-edge);
  }
  :global(.lm-notices) .lm-notice-body {
    flex-flow: row wrap;
    align-items: baseline;
    column-gap: 12px;
  }
  .lm-notice-icon {
    display: flex;
    flex: none;
    color: var(--notice-tone);
  }
  .lm-notice-icon :global(svg) {
    width: 16px;
    height: 16px;
  }
  .lm-notice-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
    line-height: 20px;
  }
  .lm-notice-body b {
    color: var(--notice-tone);
    font-size: 13px;
    font-weight: 600;
  }
  .lm-notice-body span {
    color: var(--lm-text);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .lm-notice-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    margin-left: auto;
  }
  .lm-notice-actions :global(.lm-outline) {
    height: 28px;
    padding: 0 12px;
    font-size: 12px;
    border-color: color-mix(in srgb, var(--notice-tone) 28%, transparent);
    color: var(--notice-tone);
    background-color: color-mix(in srgb, var(--notice-tone) 6%, transparent);
  }
</style>
