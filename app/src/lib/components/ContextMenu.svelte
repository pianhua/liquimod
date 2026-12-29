<script lang="ts">
  import { onMount, tick } from "svelte";
  import { focusMenuItem } from "$lib/menuNavigation";
  import { registerPopover, notifyPopoverOpened } from "$lib/esc";
  import {
    IconHeart,
    IconHeartOff,
    IconUser,
    IconPower,
    IconPowerOff,
    IconFolderOpen,
    IconFolderPlus,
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
  let submenuEl = $state<HTMLDivElement | null>(null);
  let trigger: HTMLElement | null = null;
  const pad = 10;

  function clamp(value: number, max: number) {
    return Math.max(pad, Math.min(value, max - pad));
  }

  function placeMenu() {
    if (!menuEl) return;
    const rect = menuEl.getBoundingClientRect();
    menuEl.style.left = clamp(x, window.innerWidth - rect.width) + "px";
    menuEl.style.top = clamp(y, window.innerHeight - rect.height) + "px";

    // 二级菜单采用视口坐标，不能用相对于窗口的 100% 代替主菜单的右边界。
    if (!submenuEl) return;
    const origin = menuEl.getBoundingClientRect();
    const anchor = submenuEl.previousElementSibling?.getBoundingClientRect();
    const { width, height } = submenuEl.getBoundingClientRect();
    const openLeft = origin.right + width > window.innerWidth - pad;
    const left = openLeft ? origin.left - width + 1 : origin.right - 1;
    submenuEl.dataset.side = openLeft ? "left" : "right";
    submenuEl.style.left = clamp(left, window.innerWidth - width) + "px";
    submenuEl.style.top = clamp((anchor?.top ?? origin.top) - 5, window.innerHeight - height) + "px";
  }

  $effect(placeMenu);

  function close() {
    if (menuEl?.contains(document.activeElement)) trigger?.focus({ preventScroll: true });
    onclose();
  }

  function closeSubmenu() {
    const anchor = submenuEl?.previousElementSibling;
    activeSubmenuId = null;
    if (anchor instanceof HTMLElement) anchor.focus({ preventScroll: true });
  }

  async function openSubmenu(id: string) {
    activeSubmenuId = id;
    await tick();
    if (activeSubmenuId === id) focusMenuItem(submenuEl);
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.isComposing || !menuEl) return;
    const focus = document.activeElement;
    const inSubmenu = submenuEl?.contains(focus);
    if (e.key === "Tab") {
      close();
      return;
    }
    if (e.key === "Escape") {
      if (submenuEl) closeSubmenu();
      else close();
    } else if (e.key === "ArrowLeft" && submenuEl) {
      closeSubmenu();
    } else if (e.key === "ArrowRight" && focus instanceof HTMLElement && focus.dataset.submenu) {
      void openSubmenu(focus.dataset.submenu);
    } else if (focusMenuItem(inSubmenu ? submenuEl : menuEl, e.key)) {
      if (!inSubmenu) activeSubmenuId = null;
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  onMount(() => {
    // 广播关闭其他可能残留的右键菜单
    window.dispatchEvent(new CustomEvent("liquimod-close-contextmenu"));
    const unregister = registerPopover(onclose);
    notifyPopoverOpened(onclose);
    trigger = document.activeElement as HTMLElement | null;
    menuEl?.focus({ preventScroll: true });

    const handleClickOutside = (e: MouseEvent) => {
      if (menuEl && !menuEl.contains(e.target as Node)) {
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
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("resize", onclose);
    window.addEventListener("liquimod-close-contextmenu", handleCloseOther);

    return () => {
      unregister();
      window.removeEventListener("pointerdown", handleClickOutside, { capture: true });
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("resize", onclose);
      window.removeEventListener("liquimod-close-contextmenu", handleCloseOther);
    };
  });

  function handleItemClick(item: MenuItem, e: MouseEvent) {
    e.stopPropagation();
    if (item.disabled) return;
    if (item.children && item.children.length > 0) {
      void openSubmenu(item.id);
      return;
    }
    close();
    item.action?.();
  }
</script>

<div
  bind:this={menuEl}
  role="menu"
  tabindex="-1"
  class="lm-popover lm-context"
  onscroll={placeMenu}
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
          disabled={item.disabled || item.children?.length === 0}
          aria-haspopup={item.children?.length ? "menu" : undefined}
          aria-expanded={item.children?.length ? activeSubmenuId === item.id : undefined}
          data-submenu={item.children?.length ? item.id : undefined}
          title={item.disabled && item.reason ? item.reason : item.label}
          onclick={(e) => handleItemClick(item, e)}
          onmouseenter={() => {
            if (!item.disabled && item.children?.length) activeSubmenuId = item.id;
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
                {:else if item.icon === "category"}
                  <IconFolderPlus size={14} />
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
            bind:this={submenuEl}
            aria-label={item.label}
          >
            {#each item.children as sub (sub.id)}
              <button
                type="button"
                role="menuitem"
                class="lm-option lm-context-option"
                disabled={sub.disabled}
                title={sub.disabled && sub.reason ? sub.reason : sub.label}
                onclick={(e) => handleItemClick(sub, e)}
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
    width: max-content;
    outline: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  /* 子菜单按视口定位，父级的 backdrop-filter 会改变 fixed 的定位参照。 */
  .lm-context:not(.lm-context-sub) {
    background: var(--lm-raise);
    backdrop-filter: none;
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
    white-space: nowrap;
  }
  .lm-context-side {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
    margin-left: 8px;
    color: var(--lm-sub);
  }
  .lm-context-sub { min-width: 160px; }
  .lm-context-item:has(:global([data-side=left])) .lm-context-side :global(svg) { transform: rotate(180deg); }
  .lm-context-option[aria-expanded=true] { background: var(--lm-selected); color: var(--lm-accent); }
</style>
