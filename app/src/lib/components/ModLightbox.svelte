<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { ModDto, ModImageDto } from "$lib/api";
  import { fmtSize } from "$lib/modFormat";
  import { trackPointerDrag } from "$lib/pointerDrag";
  import { IconChevronRight, IconClose, IconFolderOpen, IconRefresh, IconStar } from "./icons";

  let {
    mod, images, initialIndex, fallback, busy, oncover, onreset, onopen, onclose,
  }: {
    mod: ModDto;
    images: ModImageDto[];
    initialIndex: number;
    fallback: string | null;
    busy: boolean;
    oncover: (image: ModImageDto) => void;
    onreset: () => void;
    onopen: () => void;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let closeButton: HTMLButtonElement;
  let imageEl = $state<HTMLImageElement>();
  let stage = $state<HTMLDivElement>();
  let strip = $state<HTMLDivElement>();
  // 设为封面后服务端会把这张图移到列表首位，不能用旧序号定位。
  let selectedPath = $state(untrack(() => images[initialIndex]?.relative_path));
  let zoom = $state(1);
  let pan = $state({ x: 0, y: 0 });
  let dragging = $state(false);
  let cancelDrag: (() => void) | undefined;
  let failed = $state<string | null>(null);

  const external = $derived(mod.storage_kind === "external");
  const index = $derived(Math.max(0, images.findIndex((image) => image.relative_path === selectedPath)));
  const current = $derived(images[index]);
  const source = $derived(current?.data_url || fallback || mod.thumb);
  const available = $derived(source && source !== failed);
  const title = $derived(current?.filename || mod.name);

  onMount(() => {
    const previous = document.activeElement;
    dialog.showModal();
    closeButton.focus({ preventScroll: true });
    const resetPan = () => {
      cancelDrag?.();
      pan = { x: 0, y: 0 };
    };
    window.addEventListener("resize", resetPan);
    return () => {
      window.removeEventListener("resize", resetPan);
      cancelDrag?.();
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  });

  $effect(() => {
    const button = strip?.querySelectorAll("button")[index];
    button?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  });

  $effect(() => {
    if (!current || current.relative_path === selectedPath) return;
    selectedPath = current.relative_path;
    untrack(() => scale(1));
  });

  function constrain(x: number, y: number) {
    if (!imageEl || !stage || zoom <= 1) return { x: 0, y: 0 };
    const dx = Math.max(0, (imageEl.clientWidth * zoom - stage.clientWidth) / 2);
    const dy = Math.max(0, (imageEl.clientHeight * zoom - stage.clientHeight) / 2);
    return { x: Math.min(dx, Math.max(-dx, x)), y: Math.min(dy, Math.max(-dy, y)) };
  }

  function scale(value: number) {
    cancelDrag?.();
    zoom = Math.min(5, Math.max(.5, Math.round(value * 100) / 100));
    pan = constrain(pan.x, pan.y);
  }

  function show(next: number) {
    if (!images.length) return;
    selectedPath = images[(next + images.length) % images.length].relative_path;
    scale(1);
  }

  function changeCover() {
    if (busy || external) return;
    // 保存后按钮可能被替换，先把键盘焦点留在预览内，方向键可继续翻页。
    closeButton.focus({ preventScroll: true });
    if (!current || current.is_cover) onreset();
    else oncover(current);
  }

  function drag(event: PointerEvent) {
    if (event.button !== 0 || zoom <= 1 || dragging) return;
    const start = pan;
    const move = (pointer: PointerEvent) => {
      pan = constrain(start.x + pointer.clientX - event.clientX, start.y + pointer.clientY - event.clientY);
    };
    dragging = true;
    cancelDrag = trackPointerDrag(event, move, (release) => {
      if (release) move(release);
      else pan = start;
      dragging = false;
      cancelDrag = undefined;
    });
  }

  function handleKey(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key.toLowerCase()) {
      case "arrowright": case "d": show(index + 1); break;
      case "arrowleft": case "a": show(index - 1); break;
      case "+": case "=": scale(zoom + .25); break;
      case "-": scale(zoom - .25); break;
      case "0": scale(1); break;
      default: return;
    }
    event.preventDefault();
  }
</script>

<!-- 在浏览器顶层打开。Tab 留在预览内，Esc 由原生取消事件消费。 -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class="lm-lightbox"
  aria-label="图片预览"
  onkeydown={handleKey}
  oncancel={(event) => { event.preventDefault(); onclose(); }}
>
  <header>
    <div class="info" aria-live="polite">
      <strong title={title}>{title}</strong>
      <div>
        {#if images.length > 1}<span>{index + 1} / {images.length}</span>{/if}
        {#if current?.width && current?.height}<span>{current.width} × {current.height}</span>{/if}
        {#if current?.size_bytes}<span>{fmtSize(current.size_bytes)}</span>{/if}
        {#if current?.is_cover}<span class="cover">当前封面</span>{/if}
      </div>
    </div>
    <div class="scale" role="group" aria-label="图片缩放">
      <button type="button" aria-label="缩小" title="缩小 (-)" disabled={!available || zoom <= .5} onclick={() => scale(zoom - .25)}>−</button>
      <button type="button" class="percent" aria-label="重置缩放" title="重置缩放 (0)" onclick={() => scale(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" aria-label="放大" title="放大 (+)" disabled={!available || zoom >= 5} onclick={() => scale(zoom + .25)}>+</button>
    </div>
    <div class="actions">
      {#if current && !current.is_cover && !external}
        <button type="button" class="apply" disabled={busy || !available} onclick={changeCover}>
          <IconStar />设为封面
        </button>
      {:else if mod.cover_image && !external}
        <button type="button" class="reset" disabled={busy} onclick={changeCover}><IconRefresh />恢复默认</button>
      {/if}
      <button type="button" aria-label="打开 Mod 目录" title="打开 Mod 目录" disabled={external && mod.source_available === false} onclick={onopen}>
        <IconFolderOpen />
      </button>
      <button type="button" bind:this={closeButton} aria-label="关闭图片预览" title="关闭 (Esc)" onclick={onclose}>
        <IconClose />
      </button>
    </div>
  </header>

  <div class="viewer">
    {#if available && source}
      <img class="blur" src={source} alt="" draggable="false" />
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        bind:this={stage}
        class="stage"
        class:dragging
        class:zoomed={zoom > 1}
        onpointerdown={drag}
        ondblclick={() => scale(zoom === 1 ? 2 : 1)}
        onwheel={(e) => {
          e.preventDefault();
          if (e.deltaY) scale(zoom + (e.deltaY < 0 ? .15 : -.15));
        }}
      >
        {#key source}
          <img
            bind:this={imageEl}
            alt={title}
            src={source}
            draggable="false"
            style:transform={`translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`}
            onerror={(e) => (failed = e.currentTarget.getAttribute("src"))}
          />
        {/key}
      </div>
    {:else}
      <p role="status">无法显示这张图片</p>
    {/if}
    {#if images.length > 1}
      <button type="button" class="previous" aria-label="上一张" title="上一张 (← 或 A)" onclick={() => show(index - 1)}><IconChevronRight /></button>
      <button type="button" class="next" aria-label="下一张" title="下一张 (→ 或 D)" onclick={() => show(index + 1)}><IconChevronRight /></button>
    {/if}
  </div>

  {#if images.length > 1}
    <div class="strip" bind:this={strip} role="group" aria-label="图片列表">
      {#each images as image, i (image.relative_path || i)}
        <button
          type="button"
          aria-label={image.filename}
          aria-pressed={image === current}
          title={image.filename}
          onclick={() => show(i)}
        >
          <img src={image.data_url} loading="lazy" alt="" draggable="false" />
          {#if image.is_cover}<span aria-hidden="true"><IconStar filled /></span>{/if}
        </button>
      {/each}
    </div>
  {/if}
</dialog>

<style>
  .lm-lightbox {
    --mint: #69e5ce;
    color-scheme: dark;
    width: 100vw;
    height: 100vh;
    max-width: none;
    max-height: none;
    overflow: hidden;
    user-select: none;
    background: #070f1a;
    color: #f4f7fc;
    border: none;
    margin: 0;
    padding: 0;
  }
  .lm-lightbox[open] { display: flex; flex-direction: column; animation: appear .2s ease-out; }
  .lm-lightbox::backdrop { background: #070f1a; }
  @keyframes appear { from { opacity: 0; } }
  header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 16px;
    padding: 15px 24px;
    background: #101a28;
    border-bottom: 1px solid #ffffff12;
  }
  .info { min-width: 0; }
  strong {
    display: block;
    font-size: 15px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .info > div, .scale, .actions, .strip { display: flex; align-items: center; gap: 8px; }
  .info > div { color: #afbed2; font-size: 12px; margin-top: 3px; flex-wrap: wrap; gap: 4px 13px; }
  .cover { color: var(--mint); }
  .scale { border-radius: 11px; padding: 3px; gap: 2px; background: #07111b; }
  .actions { justify-content: flex-end; }
  .lm-lightbox button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    font-size: 13px;
    width: auto;
    min-width: 34px;
    height: 34px;
    border-radius: 9px;
    background: #ffffff0d;
    color: #f4f7fc;
    border: 1px solid #ffffff0e;
    cursor: pointer;
    transition: background-color .15s, opacity .15s;
  }
  .lm-lightbox button:hover:enabled { background: #ffffff20; }
  .lm-lightbox button:disabled { cursor: default; opacity: .45; }
  .lm-lightbox button:focus-visible { outline: 2px solid var(--mint); outline-offset: 2px; }
  .lm-lightbox :global(svg) { width: 17px; height: 17px; }
  .actions :is(.apply, .reset) { padding-inline: 12px; }
  .actions .apply { background: var(--mint); color: #07302b; font-weight: 600; }
  .actions .apply:hover:enabled { background: #98f4da; }
  .scale button { font-size: 20px; background: none; border: 0; height: 30px; }
  .scale .percent { min-width: 62px; font-size: 13px; font-weight: 600; }
  .viewer { flex: 1; min-height: 0; position: relative; overflow: hidden; display: grid; place-items: center; }
  .blur, .stage { position: absolute; inset: 0; width: 100%; height: 100%; }
  .blur { object-fit: cover; opacity: .2; filter: blur(48px); pointer-events: none; }
  .stage { display: flex; align-items: center; justify-content: center; cursor: zoom-in; touch-action: none; }
  .stage.zoomed { cursor: grab; }
  .stage.dragging { cursor: grabbing; }
  .stage img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    pointer-events: none;
    transition: transform .16s var(--lm-ease);
    box-shadow: 0 12px 48px #0004;
  }
  .stage.dragging img { transition: none; }
  .viewer button {
    position: absolute;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: #0b1520cf;
  }
  .viewer button:hover:enabled { background: #152635; }
  .previous { left: 18px; transform: rotate(180deg); }
  .next { right: 18px; }
  .strip { align-self: center; max-width: 96%; overflow-x: auto; padding: 14px; gap: 12px; }
  .strip button { position: relative; width: 52px; height: 52px; flex: none; opacity: .64; }
  .strip button:hover:enabled { opacity: 1; }
  .strip [aria-pressed=true] { opacity: 1; box-shadow: 0 0 0 2px var(--mint); }
  .strip button:focus-visible { outline-color: white; outline-offset: 4px; }
  .strip img { width: 100%; height: 100%; object-fit: cover; border-radius: inherit; }
  .strip span { position: absolute; right: 2px; top: 2px; color: #ffcf78; filter: drop-shadow(0 1px 2px #111); }
  .strip :global(svg) { width: 13px; height: 13px; }
</style>
