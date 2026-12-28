<script lang="ts">
  import { IconSearch, IconClose } from "$lib/components/icons";

  let {
    value = $bindable(""),
    placeholder = "搜索",
    label,
  }: {
    value?: string;
    placeholder?: string;
    label?: string;
  } = $props();

  let inputEl = $state<HTMLInputElement | null>(null);
</script>

<label class="lm-search" data-tauri-drag-region="false">
  <IconSearch />
  <input
    bind:this={inputEl}
    bind:value
    type="search"
    autocomplete="off"
    {placeholder}
    aria-label={label ?? placeholder}
    aria-keyshortcuts="Control+f"
    onkeydown={(e) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (value) {
        value = "";
        e.stopPropagation();
      } else {
        inputEl?.blur();
      }
    }}
  />
  {#if value}
    <button
      type="button"
      class="lm-icon"
      aria-label="清空搜索"
      title="清空搜索"
      onclick={() => {
        value = "";
        inputEl?.focus();
      }}
    >
      <IconClose />
    </button>
  {:else}
    <kbd>Ctrl F</kbd>
  {/if}
</label>
