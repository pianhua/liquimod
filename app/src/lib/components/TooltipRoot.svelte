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

  function position(el: HTMLElement, tip: TooltipInfo) {
    const { width, height } = el.getBoundingClientRect();
    const shift = tip.align === "left" ? 0 : tip.align === "right" ? width : width / 2;
    const x = Math.min(window.innerWidth - width - 10, tip.x - shift);
    const below = tip.placement === "bottom" && tip.y + height + 10 <= window.innerHeight;
    const y = below ? tip.y : tip.anchorTop - height - 8;
    el.style.left = Math.max(10, x) + "px";
    el.style.top = Math.max(10, y) + "px";
  }
</script>

{#if info}
  <div
    role="tooltip"
    class="lm-tooltip"
    use:position={info}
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
    width: max-content;
    max-width: min(360px, calc(100vw - 20px));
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
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 8;
    line-clamp: 8;
    -webkit-box-orient: vertical;
    overflow: hidden;
    text-align: left;
  }
</style>
