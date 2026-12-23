<script lang="ts">
  import { onMount } from "svelte";
  import { initGlobalTooltip, subscribeTooltip, type TooltipInfo } from "$lib/tooltip";

  let info = $state<TooltipInfo | null>(null);

  onMount(() => {
    const unlistenEvents = initGlobalTooltip();
    const unsubscribe = subscribeTooltip((next) => {
      info = next;
    });

    return () => {
      unlistenEvents();
      unsubscribe();
    };
  });

  let transformStyle = $derived.by(() => {
    if (!info) return "";
    const yTrans = info.placement === "bottom" ? "0" : "-100%";
    let xTrans = "-50%";
    if (info.align === "right") xTrans = "-100%";
    else if (info.align === "left") xTrans = "0";
    return `translate(${xTrans}, ${yTrans})`;
  });
</script>

{#if info}
  <div
    role="tooltip"
    class="lm-tooltip"
    style="left: {info.x}px; top: {info.y}px; transform: {transformStyle};"
  >
    <span class="lm-tooltip-text">{info.text}</span>
    {#if info.shortcut}
      <kbd>{info.shortcut}</kbd>
    {/if}
  </div>
{/if}

<style>
  .lm-tooltip {
    position: fixed;
    z-index: 999999;
    pointer-events: none;
    user-select: none;
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 5px 9px;
    border-radius: 8px;
    background: var(--lm-raise);
    border: 1px solid var(--lm-border);
    box-shadow: var(--lm-shadow);
    color: var(--lm-ink);
    font-size: 12px;
    line-height: 1.4;
    transition: opacity 0.15s;
  }
  .lm-tooltip-text {
    white-space: nowrap;
    text-align: left;
  }
</style>
