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
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    padding: 9px 12px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--lm-info) 30%, transparent);
    background: color-mix(in srgb, var(--lm-info) 10%, transparent);
    color: var(--lm-text);
    font-size: 13px;
    min-width: 0;
  }
  .lm-notice-warn {
    border-color: color-mix(in srgb, var(--lm-warn) 32%, transparent);
    background: color-mix(in srgb, var(--lm-warn) 11%, transparent);
  }
  .lm-notice-danger {
    border-color: color-mix(in srgb, var(--lm-bad) 36%, transparent);
    background: color-mix(in srgb, var(--lm-bad) 10%, transparent);
  }
  .lm-notice-icon {
    display: flex;
    flex: none;
    color: var(--lm-info);
  }
  .lm-notice-icon :global(svg) {
    width: 16px;
    height: 16px;
  }
  .lm-notice-warn .lm-notice-icon {
    color: var(--lm-warn);
  }
  .lm-notice-danger .lm-notice-icon {
    color: var(--lm-bad);
  }
  .lm-notice-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-width: 0;
    line-height: 1.45;
  }
  .lm-notice-body b {
    color: var(--lm-ink);
    font-size: 13px;
    font-weight: 600;
  }
  .lm-notice-body span {
    color: var(--lm-sub);
    font-size: 12.5px;
    overflow-wrap: anywhere;
  }
  .lm-notice-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    margin-left: auto;
  }
  .lm-notice-actions :global(.lm-outline) {
    height: 29px;
    padding: 0 10px;
    font-size: 12px;
  }
</style>
