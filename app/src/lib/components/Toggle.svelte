<script lang="ts">
  import { currentLibrary } from "$lib/libraryContext";
  const library = currentLibrary();
  let {
    checked,
    disabled = false,
    pending = false,
    title = undefined,
    onchange,
    ariaLabel = "启用",
  }: {
    checked: boolean;
    disabled?: boolean;
    /** 提交中：禁止重复提交，但不改变 aria-checked 真值 */
    pending?: boolean;
    /** 禁用或提交中的原因，作为 title 提示 */
    title?: string;
    onchange: (next: boolean) => void;
    ariaLabel?: string;
  } = $props();
</script>

{#if !library?.resourceOnly}
<button
  type="button"
  role="switch"
  aria-label={ariaLabel}
  aria-checked={checked}
  aria-busy={pending || undefined}
  disabled={disabled || pending}
  {title}
  class="lm-sw"
  class:lm-busy={pending}
  onclick={() => {
    if (!disabled && !pending) onchange(!checked);
  }}
></button>
{/if}

<style>
  .lm-sw {
    flex: none;
  }
  .lm-sw.lm-busy {
    opacity: 0.6;
  }
</style>
