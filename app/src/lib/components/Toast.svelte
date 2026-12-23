<script lang="ts">
  import { toasts } from "$lib/toast.svelte";
  import { IconCheckCircle, IconAlertTriangle } from "$lib/components/icons";

  function looksWarn(message: string): boolean {
    return /失败|错误|不能|未/.test(message);
  }
</script>

<div class="lm-toast-stack" aria-live="polite">
  {#each toasts as t (t.id)}
    {@const warn = t.kind === "warn" || looksWarn(t.message)}
    <div class="lm-toast lm-visible" class:lm-warning={warn} role="status">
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
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    max-width: 90%;
    pointer-events: none;
  }
  .lm-toast-stack .lm-toast {
    position: relative;
    left: auto;
    bottom: auto;
    max-width: 100%;
    transform: translateY(10px);
  }
  .lm-toast-stack .lm-toast.lm-visible {
    transform: translateY(0);
  }
</style>
