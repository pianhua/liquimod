<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    open = $bindable(false),
    title,
    confirmLabel,
    danger = false,
    onconfirm,
    children,
  }: {
    open?: boolean;
    title: string;
    confirmLabel?: string;
    danger?: boolean;
    onconfirm?: (data: FormData) => void | Promise<void>;
    children?: Snippet;
  } = $props();

  let el = $state<HTMLDialogElement | null>(null);
  let restoreEl: HTMLElement | null = null;

  $effect(() => {
    if (!el) return;
    if (open && !el.open) {
      restoreEl = document.activeElement as HTMLElement | null;
      el.showModal();
      el.querySelector<HTMLElement>("input, select, textarea")?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  });

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const data = new FormData(form);
    open = false;
    void onconfirm?.(data);
  }
</script>

<dialog
  class="lm-dialog"
  aria-label={title}
  bind:this={el}
  onclose={() => {
    open = false;
    restoreEl?.focus({ preventScroll: true });
  }}
>
  <form onsubmit={handleSubmit}>
    <header>
      <h2>{title}</h2>
      <button type="button" class="lm-icon" aria-label="关闭" title="关闭" onclick={() => (open = false)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6 6 18M6 6l12 12" />
        </svg>
      </button>
    </header>
    {@render children?.()}
    <footer>
      {#if confirmLabel}
        <button type="button" class="lm-outline" onclick={() => (open = false)}>取消</button>
        <button type="submit" class={danger ? "lm-solid" : "lm-primary"}>{confirmLabel}</button>
      {:else}
        <button type="button" class="lm-outline" onclick={() => (open = false)}>知道了</button>
      {/if}
    </footer>
  </form>
</dialog>
