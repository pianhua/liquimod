<script lang="ts">
  import { onMount } from "svelte";
  import { registerPopover, notifyPopoverOpened } from "$lib/esc";
  import {
    IconHeart,
    IconHeartOff,
    IconUser,
    IconPower,
    IconPowerOff,
    IconFolderOpen,
    IconTag,
    IconPencil,
    IconTrash,
    IconChevronRight,
    IconChevronDown,
  } from "$lib/components/icons";

  export interface MenuItem {
    id: string;
    label: string;
    icon?: string;
    shortcut?: string;
    danger?: boolean;
    disabled?: boolean;
    /** 禁用原因：作为 title 提示，不写进标签 */
    reason?: string;
    divider?: boolean;
    children?: MenuItem[];
    action?: () => void;
  }

  let {
    x,
    y,
    items,
    onclose,
  }: {
    x: number;
    y: number;
    items: MenuItem[];
    onclose: () => void;
  } = $props();

  let menuEl = $state<HTMLDivElement | null>(null);
  let activeSubmenuId = $state<string | null>(null);
  let adjustedX = $state<number | null>(null);
  let adjustedY = $state<number | null>(null);
  let submenuPlacement = $state<"right" | "left">("right");

  let computedX = $derived(adjustedX ?? x);
  let computedY = $derived(adjustedY ?? y);

  $effect(() => {
    if (menuEl) {
      const rect = menuEl.getBoundingClientRect();
      const pad = 10;
      let targetX = x;
      let targetY = y;
      if (targetX + rect.width > window.innerWidth - pad) {
        targetX = Math.max(pad, window.innerWidth - rect.width - pad);
      }
      if (targetY + rect.height > window.innerHeight - pad) {
        targetY = Math.max(pad, window.innerHeight - rect.height - pad);
      }
      adjustedX = targetX;
      adjustedY = targetY;

      if (targetX + rect.width + 160 > window.innerWidth - pad) {
        submenuPlacement = "left";
      } else {
        submenuPlacement = "right";
      }
    }
  });

  onMount(() => {
    // 广播关闭其他可能残留的右键菜单
    window.dispatchEvent(new CustomEvent("liquimod-close-contextmenu"));
    const unregister = registerPopover(onclose);
    notifyPopoverOpened(onclose);

    const handleClickOutside = (e: MouseEvent) => {
      if (menuEl && !menuEl.contains(e.target as Node)) {
        onclose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onclose();
      }
    };

    const handleWindowBlur = () => {
      onclose();
    };

    const handleCloseOther = () => {
      onclose();
    };

    window.addEventListener("pointerdown", handleClickOutside, { capture: true });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("resize", onclose);
    window.addEventListener("liquimod-close-contextmenu", handleCloseOther);

    return () => {
      unregister();
      window.removeEventListener("pointerdown", handleClickOutside, { capture: true });
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("resize", onclose);
      window.removeEventListener("liquimod-close-contextmenu", handleCloseOther);
    };
  });

  function handleItemClick(item: MenuItem, e: MouseEvent) {
    e.stopPropagation();
    if (item.disabled) return;
    if (item.children && item.children.length > 0) {
      activeSubmenuId = activeSubmenuId === item.id ? null : item.id;
      return;
    }
    onclose();
    item.action?.();
  }
</script>

<div
  bind:this={menuEl}
  role="menu"
  tabindex="-1"
  class="lm-popover lm-context"
  style="left: {computedX}px; top: {computedY}px; transition: none !important;"
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each items as item (item.id)}
    {#if item.divider}
      <hr />
    {:else}
      <div class="lm-context-item">
        <button
          type="button"
          role="menuitem"
          class="lm-option lm-context-option"
          class:lm-context-danger={item.danger}
          disabled={item.disabled}
          title={item.disabled && item.reason ? item.reason : item.label}
          onclick={(e) => handleItemClick(item, e)}
          onmouseenter={() => {
            if (item.children) activeSubmenuId = item.id;
            else activeSubmenuId = null;
          }}
        >
          <span class="lm-context-main">
            {#if item.icon}
              <span class="lm-context-icon">
                {#if item.icon === "💖" || item.icon === "fav"}
                  <IconHeart size={14} class="lm-context-fav" />
                {:else if item.icon === "💔" || item.icon === "unfav"}
                  <IconHeartOff size={14} />
                {:else if item.icon === "🎯" || item.icon === "detail"}
                  <IconUser size={14} />
                {:else if item.icon === "⚡" || item.icon === "enable"}
                  <IconPower size={14} />
                {:else if item.icon === "🚫" || item.icon === "disable"}
                  <IconPowerOff size={14} />
                {:else if item.icon === "📂" || item.icon === "open"}
                  <IconFolderOpen size={14} />
                {:else if item.icon === "🏷️" || item.icon === "tag"}
                  <IconTag size={14} />
                {:else if item.icon === "✏️" || item.icon === "rename"}
                  <IconPencil size={14} />
                {:else if item.icon === "🗑️" || item.icon === "uninstall"}
                  <IconTrash size={14} />
                {:else if item.icon === "up"}
                  <IconChevronDown size={14} class="lm-context-up" />
                {:else if item.icon === "down"}
                  <IconChevronDown size={14} />
                {:else}
                  <span class="lm-context-emoji">{item.icon}</span>
                {/if}
              </span>
            {/if}
            <span class="lm-context-label">{item.label}</span>
          </span>

          <span class="lm-context-side">
            {#if item.shortcut}
              <kbd>{item.shortcut}</kbd>
            {/if}
            {#if item.children}
              <IconChevronRight size={13} />
            {/if}
          </span>
        </button>

        {#if item.children && activeSubmenuId === item.id}
          <div
            role="menu"
            tabindex="-1"
            class="lm-popover lm-context lm-context-sub"
            class:lm-context-sub-left={submenuPlacement === "left"}
            style="transition: none !important;"
          >
            {#each item.children as sub (sub.id)}
              <button
                type="button"
                role="menuitem"
                class="lm-option lm-context-option"
                onclick={(e) => {
                  e.stopPropagation();
                  onclose();
                  sub.action?.();
                }}
              >
                {#if sub.icon}
                  <span class="lm-context-icon">{sub.icon}</span>
                {/if}
                <span class="lm-context-label">{sub.label}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  {/each}
</div>

<style>
  .lm-context {
    position: fixed;
    z-index: 50;
    min-width: 190px;
    padding: 5px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .lm-context-item {
    position: relative;
  }
  .lm-context-option {
    justify-content: space-between;
  }
  .lm-context-danger {
    color: var(--lm-bad);
  }
  .lm-context-danger:not(:disabled):hover {
    color: var(--lm-bad);
    background: color-mix(in srgb, var(--lm-bad) 14%, transparent);
  }
  .lm-context-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .lm-context-icon {
    width: 16px;
    height: 16px;
    display: inline-grid;
    place-items: center;
    flex: none;
    color: var(--lm-sub);
  }
  :global(.lm-context-fav) {
    color: var(--lm-bad);
  }
  .lm-context-emoji {
    font-size: 13px;
    line-height: 1;
  }
  :global(.lm-context-up) {
    transform: rotate(180deg);
  }
  .lm-context-label {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-context-side {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
    margin-left: 8px;
    color: var(--lm-sub);
  }
  .lm-context-sub {
    top: -5px;
    left: calc(100% + 4px);
    min-width: 160px;
  }
  .lm-context-sub-left {
    left: auto;
    right: calc(100% + 4px);
  }
</style>
