<script lang="ts">
  import { toasts } from "$lib/toast.svelte";
  import { IconCheckCircle, IconAlertTriangle } from "$lib/components/icons";

  let stack: HTMLDivElement;
  $effect(() => {
    // 模态预览中设置封面等操作的结果也要能看见。
    if (!toasts.length || !stack.showPopover || !document.querySelector("dialog[open]")) return;
    stack.popover = "manual";
    stack.showPopover();
    return () => {
      stack.hidePopover();
      stack.removeAttribute("popover");
    };
  });
</script>

<div class="lm-toast-stack" aria-live="polite" bind:this={stack}>
  {#each toasts as t (t.id)}
    {@const warn = t.kind === "warn"}
    <div class="lm-toast" class:lm-warning={warn} role="status">
      {#if warn}
        <IconAlertTriangle size={15} />
      {:else}
        <IconCheckCircle size={15} />
      {/if}
      <span>{t.message}</span>
    </div>
  {/each}
</div>

<style>
  .lm-toast-stack {
    position: fixed;
    inset: auto 5% 24px;
    width: auto;
    border: none;
    background: transparent;
    margin: 0;
    padding: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
  }
  :global(body:has(.lm-batch):not(:has(dialog[open]))) .lm-toast-stack {
    bottom: 84px;
  }
  :global(body:has(.lm-lightbox[open] .strip)) .lm-toast-stack {
    bottom: 104px;
  }
  :global(body:has(.lm-install):not(:has(dialog[open]))) .lm-toast-stack {
    left: 24px;
    right: calc(476px + 40px);
    align-items: flex-start;
  }
  .lm-toast {
    --tone: var(--lm-accent);
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 11px 16px;
    max-width: min(100%, 620px);
    color: var(--lm-ink);
    font-size: 13px;
    overflow-wrap: anywhere;
    background: var(--lm-floating);
    backdrop-filter: var(--lm-glass-filter);
    box-shadow: var(--lm-shadow);
    border-radius: var(--lm-popover-radius);
    border: 1px solid var(--lm-line);
    animation: toast-enter .2s var(--lm-ease);
  }
  .lm-toast :global(svg) { width: 18px; height: 18px; flex: none; color: var(--tone); }
  .lm-toast.lm-warning { --tone: var(--lm-warn); }
  @keyframes toast-enter {
    from { opacity: 0; transform: translateY(8px); }
  }
</style>
