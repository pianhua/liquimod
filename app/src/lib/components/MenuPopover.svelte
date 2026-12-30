<script lang="ts">
  import { onMount, tick, type Snippet } from "svelte";
  import { pushEscHandler, registerPopover, notifyPopoverOpened } from "$lib/esc";
  import { focusMenuItem, menuOrigin } from "$lib/menuNavigation";

  export interface MenuOption {
    id: string;
    label: string;
    detail?: string;
    icon?: Snippet;
    chosen?: boolean;
    disabled?: boolean;
    /** 禁用原因：作为 title 提示，不写进标签 */
    reason?: string;
    divider?: boolean;
    action?: () => void;
  }

  let {
    anchor,
    options,
    label = "菜单",
    onclose,
  }: {
    anchor: HTMLElement | null;
    options: MenuOption[];
    label?: string;
    onclose: () => void;
  } = $props();

  let el = $state<HTMLDivElement | null>(null);
  let pos = $state({ left: 8, top: 8, origin: "center top" });
  let ready = $state(false);

  function close(restoreFocus = false) {
    onclose();
    if (restoreFocus) anchor?.focus({ preventScroll: true });
  }

  function place() {
    if (!el || !anchor) return;
    const r = anchor.getBoundingClientRect();
    // 标题区可能有多行名称和数量，按整行确定纵向边界，横向仍贴齐触发按钮。
    const row = anchor.closest(".lm-actions")?.getBoundingClientRect();
    const start = row?.top ?? r.top - 6;
    const end = row?.bottom ?? r.bottom + 6;
    const above = start - 8;
    const below = window.innerHeight - end - 8;
    el.style.maxHeight = `min(70vh, ${Math.max(above, below)}px)`;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const top = Math.max(8, h <= below ? end : start - h);
    pos = { left, top, origin: menuOrigin(r, left, w, h > below) };
    ready = true;
  }

  onMount(() => {
    const unregister = registerPopover(close);
    notifyPopoverOpened(close);
    const unesc = pushEscHandler(() => {
      close(true);
      return true;
    });

    // 保留触发器的 DOM 上下文，同时越过卡片裁切、抽屉和滚动容器。
    if (el?.showPopover) {
      el.popover = "manual";
      el.showPopover();
    }
    place();
    void tick().then(() => {
      if (document.activeElement === anchor) {
        const selected = el?.querySelector<HTMLButtonElement>("button[aria-checked=true]:enabled");
        (selected ?? el?.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
      }
    });

    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (el?.contains(t)) return;
      if (anchor?.contains(t)) return; // 交给触发按钮自身的开合逻辑
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Tab") {
        close(true);
        return;
      }
      if (focusMenuItem(el, e.key)) e.preventDefault();
    };
    const onDismiss = () => close();
    const onScroll = (event: Event) => {
      if (!el?.contains(event.target as Node)) close();
    };

    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("blur", onDismiss);
    document.addEventListener("scroll", onScroll, true);

    return () => {
      unregister();
      unesc();
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("blur", onDismiss);
      document.removeEventListener("scroll", onScroll, true);
    };
  });
</script>

<div
  bind:this={el}
  class="lm-popover"
  role="menu"
  aria-label={label}
  tabindex="-1"
  style="left: {pos.left}px; top: {pos.top}px; visibility: {ready ? 'visible' : 'hidden'}"
  style:--lm-menu-origin={pos.origin}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each options as o (o.id)}
    {#if o.divider}
      <hr />
    {:else}
      <button
        type="button"
        role={o.chosen === undefined ? "menuitem" : "menuitemradio"}
        aria-checked={o.chosen === undefined ? undefined : o.chosen}
        class="lm-option"
        class:lm-chosen={o.chosen}
        disabled={o.disabled}
        title={o.disabled && o.reason ? o.reason : o.label}
        onclick={() => {
          close(true);
          o.action?.();
        }}
      >
        {#if o.icon}{@render o.icon()}{/if}
        {#if o.detail}
          <span class="lm-option-copy">
            <span>{o.label}</span>
            <small>{o.detail}</small>
          </span>
        {:else}
          <span>{o.label}</span>
        {/if}
        {#if o.chosen}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m5 12 5 5 9-10" />
          </svg>
        {/if}
      </button>
    {/if}
  {/each}
</div>

<style>
  .lm-popover:has(.lm-option-copy) {
    min-width: min(218px, 96vw);
  }

  .lm-option-copy {
    display: grid;
    gap: 1px;
    padding-block: 2px;
    min-width: 0;
  }

  .lm-option-copy small {
    font-size: 11px;
    color: var(--lm-sub);
  }
</style>
