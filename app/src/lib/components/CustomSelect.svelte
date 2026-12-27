<script module lang="ts">
  import type { Component } from "svelte";

  export interface SelectOption<V> {
    value: V;
    label: string;
    icon?: Component<{ size?: number; class?: string }> | string;
  }
</script>

<script lang="ts" generics="T extends string | number | boolean | null">
  import { onMount } from "svelte";
  import { pushEscHandler, registerPopover, notifyPopoverOpened } from "$lib/esc";
  import { IconChevronDown, IconCheckCircle } from "$lib/components/icons";

  let {
    value = $bindable(),
    options,
    placeholder = "请选择",
    size = "sm",
    className = "",
    onChange,
  }: {
    value: T;
    options: SelectOption<T>[];
    placeholder?: string;
    size?: "xs" | "sm" | "md";
    className?: string;
    onChange?: (val: T) => void;
  } = $props();

  let open = $state(false);
  let focusedIndex = $state(-1);
  let hoveredIndex = $state(-1);
  let focusSource = $state<"keyboard" | "pointer" | "none">("none");
  let rootEl: HTMLDivElement | null = $state(null);

  let currentOption = $derived(options.find((o) => o.value === value));

  const closeSelf = () => {
    open = false;
  };

  $effect(() => {
    return registerPopover(closeSelf);
  });

  $effect(() => {
    if (open) {
      notifyPopoverOpened(closeSelf);
      const idx = options.findIndex((o) => o.value === value);
      focusedIndex = idx >= 0 ? idx : 0;
      hoveredIndex = -1;
      focusSource = "none";
      return pushEscHandler(() => {
        open = false;
        return true;
      });
    }
  });

  function toggleOpen(e: MouseEvent) {
    e.stopPropagation();
    open = !open;
  }

  function selectOption(opt: SelectOption<T>, e?: MouseEvent) {
    if (e) e.stopPropagation();
    value = opt.value;
    open = false;
    hoveredIndex = -1;
    focusSource = "none";
    onChange?.(opt.value);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!open) {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        open = true;
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusedIndex = (focusedIndex + 1) % options.length;
      focusSource = "keyboard";
      hoveredIndex = -1;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      focusedIndex = (focusedIndex - 1 + options.length) % options.length;
      focusSource = "keyboard";
      hoveredIndex = -1;
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (focusedIndex >= 0 && focusedIndex < options.length) {
        selectOption(options[focusedIndex]);
      }
    } else if (e.key === "Tab") {
      open = false;
    }
  }

  onMount(() => {
    function onDocClick(e: MouseEvent) {
      if (rootEl && !rootEl.contains(e.target as Node)) {
        open = false;
      }
    }
    window.addEventListener("click", onDocClick);
    return () => {
      window.removeEventListener("click", onDocClick);
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  bind:this={rootEl}
  class="lm-select {className}"
  onkeydown={handleKeydown}
  tabindex="-1"
  role="group"
>
  <button
    type="button"
    role="combobox"
    aria-expanded={open}
    aria-haspopup="listbox"
    aria-controls="custom-select-listbox"
    class="lm-plain lm-select-trigger lm-select-{size}"
    class:lm-select-open={open}
    onclick={toggleOpen}
  >
    <span class="lm-select-value">
      {#if currentOption?.icon}
        {#if typeof currentOption.icon === "string"}
          <span class="lm-select-glyph">{currentOption.icon}</span>
        {:else}
          {@const IconComp = currentOption.icon}
          <span class="lm-select-glyph"><IconComp size={14} /></span>
        {/if}
      {/if}
      <span class="lm-select-label">{currentOption?.label ?? placeholder}</span>
    </span>
    <IconChevronDown size={13} class="lm-select-caret {open ? 'lm-select-caret-open' : ''}" />
  </button>

  {#if open}
    <div
      id="custom-select-listbox"
      class="lm-popover lm-select-menu"
      role="listbox"
      tabindex="-1"
      onmouseleave={() => {
        hoveredIndex = -1;
        if (focusSource === "pointer") focusSource = "none";
      }}
    >
      {#each options as opt, idx (opt.value ?? idx)}
        {@const isSelected = opt.value === value}
        {@const isFocused = idx === focusedIndex && focusSource === "keyboard"}
        {@const isHovered = idx === hoveredIndex}
        <button
          type="button"
          role="option"
          aria-selected={isSelected}
          class="lm-option lm-select-option"
          class:lm-chosen={isSelected}
          class:lm-focus={isFocused || isHovered}
          onclick={(e) => selectOption(opt, e)}
          onmouseenter={() => {
            hoveredIndex = idx;
            focusedIndex = idx;
            focusSource = "pointer";
          }}
        >
          {#if opt.icon}
            {#if typeof opt.icon === "string"}
              <span class="lm-select-glyph">{opt.icon}</span>
            {:else}
              {@const IconComp = opt.icon}
              <span class="lm-select-glyph"><IconComp size={14} /></span>
            {/if}
          {/if}
          <span class="lm-select-option-label">{opt.label}</span>
          {#if isSelected}
            <IconCheckCircle size={14} />
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .lm-select {
    position: relative;
    display: inline-flex;
    align-items: center;
    user-select: none;
  }
  .lm-select-trigger {
    gap: 6px;
    color: var(--lm-text);
  }
  .lm-select-xs {
    height: 26px;
    font-size: 11px;
    padding: 0 9px;
  }
  .lm-select-sm {
    height: 30px;
    font-size: 12px;
    padding: 0 10px;
  }
  .lm-select-md {
    height: 34px;
    font-size: 13px;
    padding: 0 12px;
  }
  .lm-select-open {
    box-shadow: inset 0 0 0 1px var(--lm-accent);
    color: var(--lm-ink);
  }
  .lm-select-value {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
  }
  .lm-select-glyph {
    display: inline-flex;
    align-items: center;
    color: var(--lm-accent);
    flex: none;
  }
  .lm-select-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-select-caret {
    color: var(--lm-sub);
    transition: transform 0.16s;
    flex: none;
  }
  .lm-select-caret-open {
    transform: rotate(180deg);
    color: var(--lm-accent);
  }
  .lm-select-menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    margin-top: 0;
    min-width: 150px;
    max-height: 260px;
    overflow-y: auto;
    z-index: 50;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .lm-select-option {
    width: 100%;
  }
  .lm-select-option.lm-focus {
    background: var(--lm-hover);
    color: var(--lm-ink);
  }
  .lm-select-option-label {
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
