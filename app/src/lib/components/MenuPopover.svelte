<script lang="ts">
  import { onMount, tick, type Snippet } from "svelte";
  import { pushEscHandler, registerPopover, notifyPopoverOpened } from "$lib/esc";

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
  let pos = $state({ left: 8, top: 8 });
  let ready = $state(false);

  function close() {
    onclose();
  }

  function place() {
    if (!el || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8));
    const top = Math.max(8, r.bottom + h + 12 < window.innerHeight ? r.bottom + 6 : r.top - h - 6);
    pos = { left, top };
    ready = true;
  }

  onMount(() => {
    const unregister = registerPopover(close);
    notifyPopoverOpened(close);
    const unesc = pushEscHandler(() => {
      close();
      return true;
    });

    place();
    void tick().then(() => {
      if (document.activeElement === anchor) {
        el?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
      }
    });

    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (el?.contains(t)) return;
      if (anchor?.contains(t)) return; // 交给触发按钮自身的开合逻辑
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        close();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const items = [...(el?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
        if (!items.length) return;
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus({ preventScroll: true });
      }
    };
    const onDismiss = () => close();

    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("blur", onDismiss);

    return () => {
      unregister();
      unesc();
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("blur", onDismiss);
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
          close();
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
