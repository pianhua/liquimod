<script lang="ts">
  import { IconClose, IconSearch } from "./icons";

  let {
    label,
    placeholder = label,
    clearLabel = "清空搜索",
    value = $bindable(""),
    input = $bindable(),
    disabled = false,
    oninput,
  }: {
    label: string;
    placeholder?: string;
    clearLabel?: string;
    value: string;
    input?: HTMLInputElement;
    disabled?: boolean;
    oninput?: () => void;
  } = $props();

  function clear() {
    if (disabled || !value) return;
    value = "";
    oninput?.();
    input?.focus({ preventScroll: true });
  }
</script>

<div class="lm-find">
  <IconSearch />
  <input class="lm-field" type="search" autocomplete="off" aria-label={label}
    {placeholder} {disabled} bind:value bind:this={input} {oninput}
    onkeydowncapture={(event) => {
      if (event.key !== "Escape" || event.isComposing || !value) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
    }}
  />
  {#if value}
    <button type="button" class="lm-icon" aria-label={clearLabel} title={clearLabel} {disabled} onclick={clear}>
      <IconClose />
    </button>
  {/if}
</div>

<style>
  .lm-find {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    color: var(--lm-sub);
  }
  .lm-find > :global(svg) { position: absolute; left: 12px; pointer-events: none; }
  .lm-find input.lm-field {
    height: var(--lm-control-height);
    padding-inline: 36px;
    margin: 0;
    border-radius: var(--lm-pill);
  }
  .lm-find button {
    position: absolute;
    right: 4px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    color: var(--lm-sub);
  }
  .lm-find button :global(svg) { width: 14px; height: 14px; }
</style>
