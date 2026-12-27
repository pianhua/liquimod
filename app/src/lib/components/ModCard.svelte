<script lang="ts">
  import type { CategoryDto, ModDto } from "$lib/api";
  import CategoryMenu from "./CategoryMenu.svelte";
  import { IconFolderOpen, IconPencil, IconTrash } from "$lib/components/icons";

  let {
    mod,
    categories,
    catLabel,
    mutationLocked = false,
    ontoggle,
    onrename,
    onuninstall,
    onopen,
    onmove,
    onmenu,
  }: {
    mod: ModDto;
    categories: CategoryDto[];
    catLabel: string;
    mutationLocked?: boolean;
    ontoggle: (next: boolean) => void;
    onrename: (name: string) => Promise<boolean>;
    onuninstall: () => Promise<void>;
    onopen: () => void;
    onmove: (categoryId: number | null) => void;
    onmenu?: (e: MouseEvent, mod: ModDto) => void;
  } = $props();

  let renaming = $state(false);
  let draft = $state("");
  let confirming = $state(false);
  let busy = $state(false);
  let cancelled = $state(false);
  let imgError = $state(false);
  let isExternal = $derived(mod.storage_kind === "external");
  let sourceOffline = $derived(isExternal && mod.source_available === false);

  function fmtSize(b: number): string {
    if (b < 0) return "—";
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
    return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function fmtDate(ts: number): string {
    const d = new Date(ts * 1000);
    return `${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function startRename() {
    if (mutationLocked) return;
    draft = mod.name;
    renaming = true;
  }

  async function commitRename() {
    if (cancelled) {
      cancelled = false;
      return;
    }
    if (mutationLocked) {
      renaming = false;
      return;
    }
    const v = draft.trim();
    if (!v || v === mod.name || busy) {
      renaming = false;
      return;
    }
    busy = true;
    try {
      const ok = await onrename(v);
      if (ok) renaming = false;
    } finally {
      busy = false;
    }
  }

  async function confirmUninstall() {
    if (busy || mutationLocked) {
      if (mutationLocked) confirming = false;
      return;
    }
    busy = true;
    try {
      await onuninstall();
    } finally {
      busy = false;
      confirming = false;
    }
  }

  function onCardKeydown(e: KeyboardEvent) {
    if (renaming || confirming || sourceOffline) return;
    if (e.key !== " " && e.key !== "Enter") return;
    if ((e.target as HTMLElement).closest("button, input, select")) return;
    e.preventDefault();
    ontoggle(!mod.enabled);
  }
  function focusOn(el: HTMLElement) {
    el.focus();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  role="listitem"
  tabindex="0"
  aria-label={mod.name}
  class="lm-modrow lm-modcard"
  onkeydown={onCardKeydown}
  oncontextmenu={(e) => {
    if (onmenu) {
      e.preventDefault();
      e.stopPropagation();
      onmenu(e, mod);
    }
  }}
>
  {#if confirming}
    <div class="lm-modcard-confirm">
      <p>
        {isExternal ? "确认断开" : "确认卸载"} <b>{mod.name}</b>？<br />
        {isExternal ? "仅移除 LiquiMod 索引与部署，源文件不会被删除" : "文件将被删除"}
      </p>
      <div class="lm-modcard-confirm-actions">
        <button type="button" class="lm-outline" onclick={() => (confirming = false)}>取消</button>
        <button
          type="button"
          class="lm-solid"
          disabled={busy || mutationLocked}
          onclick={confirmUninstall}
        >
          {busy ? "处理中…" : isExternal ? "确认断开" : "确认卸载"}
        </button>
      </div>
    </div>
  {:else}
    <div class="lm-modcard-art">
      {#if mod.thumb && !imgError}
        <img
          src={mod.thumb}
          alt=""
          draggable="false"
          onerror={() => (imgError = true)}
        />
      {:else}
        <div class="lm-modcard-noart" aria-hidden="true">{mod.name.slice(0, 1)}</div>
      {/if}
    </div>
    <div class="lm-modcard-body">
      {#if renaming}
        <input
          bind:value={draft}
          aria-label={`新名字 ${mod.name}`}
          class="lm-field lm-modcard-rename"
          onkeydown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              void commitRename();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelled = true;
              renaming = false;
            }
          }}
          onblur={commitRename}
          use:focusOn
        />
      {:else}
        <p class="lm-modcard-name" title={mod.name}>{mod.name}</p>
        <p class="lm-modcard-meta">
          {fmtSize(mod.size_bytes)} · {mod.file_count < 0 ? "—" : mod.file_count} 文件 · {fmtDate(mod.installed_at)}
        </p>
        <div class="lm-modcard-foot">
          {#if sourceOffline}
            <span class="lm-badge lm-warning" title="外部源目录当前不可访问">离线</span>
          {/if}
          <span class="lm-badge">{catLabel}</span>
        </div>
      {/if}
    </div>
    {#if !renaming}
      <button
        type="button"
        class="lm-sw lm-modcard-sw"
        role="switch"
        aria-checked={mod.enabled}
        aria-label={`启用 ${mod.name}`}
        disabled={sourceOffline}
        title={sourceOffline ? "外部源离线" : undefined}
        onclick={(e) => {
          e.stopPropagation();
          if (sourceOffline) return;
          ontoggle(!mod.enabled);
        }}
      ></button>
      <div class="lm-card-actions">
        <button
          type="button"
          class="lm-card-action"
          aria-label={`打开目录 ${mod.name}`}
          title={sourceOffline ? "外部源目录当前不可访问" : "打开目录"}
          disabled={sourceOffline}
          onclick={onopen}
        >
          <IconFolderOpen size={15} />
        </button>
        <button
          type="button"
          class="lm-card-action"
          aria-label={`重命名 ${mod.name}`}
          title={mutationLocked ? "游戏运行期间暂不支持重命名" : "重命名"}
          disabled={mutationLocked}
          onclick={startRename}
        >
          <IconPencil size={15} />
        </button>
        <CategoryMenu
          {categories}
          current={mod.category_id}
          label={`移到分类 ${mod.name}`}
          onpick={onmove}
        />
        <button
          type="button"
          class="lm-card-action lm-card-action-danger"
          aria-label={`${isExternal ? "断开连接" : "卸载"} ${mod.name}`}
          title={mutationLocked
            ? `游戏运行期间暂不支持${isExternal ? "断开连接" : "卸载"}`
            : (isExternal ? "断开连接（不删除源文件）" : "卸载")}
          disabled={mutationLocked}
          onclick={() => {
            if (mutationLocked) return;
            confirming = true;
          }}
        >
          <IconTrash size={15} />
        </button>
      </div>
    {/if}
  {/if}
</div>

<style>
  .lm-modcard {
    position: relative;
    overflow: hidden;
    min-width: 0;
    background: var(--lm-panel);
    border-radius: 10px;
    transition: box-shadow 0.18s;
  }
  .lm-modcard:hover {
    box-shadow: 0 0 0 1px var(--lm-border), 0 4px 16px #0001;
  }
  .lm-modcard:focus-visible {
    outline: 2px solid var(--lm-accent);
    outline-offset: -2px;
  }
  .lm-modcard-art {
    position: relative;
    width: 100%;
    aspect-ratio: 1.75;
    overflow: hidden;
    background: radial-gradient(
      ellipse at 55% 80%,
      color-mix(in srgb, var(--lm-accent) 16%, var(--lm-panel)),
      var(--lm-canvas) 92%
    );
  }
  .lm-modcard-art img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: scale 0.32s cubic-bezier(0.2, 0.8, 0.25, 1);
  }
  .lm-modcard:hover .lm-modcard-art img {
    scale: 1.035;
  }
  .lm-modcard-noart {
    width: 100%;
    height: 100%;
    display: grid;
    place-items: center;
    font-size: 30px;
    font-weight: 600;
    color: var(--lm-sub);
  }
  .lm-modcard-body {
    position: relative;
    min-width: 0;
    padding: 11px 57px 12px 13px;
  }
  .lm-modcard-name {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    color: var(--lm-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-modcard-meta {
    margin: 4px 0 0;
    font-size: 12px;
    color: var(--lm-sub);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-modcard-foot {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 8px;
    min-width: 0;
  }
  .lm-modcard-sw {
    position: absolute;
    right: 13px;
    bottom: 20px;
  }
  .lm-card-actions {
    position: absolute;
    top: 8px;
    right: 8px;
    display: flex;
    align-items: center;
    gap: 4px;
    opacity: 0;
    transition: opacity 0.14s;
  }
  .lm-modcard:hover .lm-card-actions,
  .lm-modcard:focus-within .lm-card-actions {
    opacity: 1;
  }
  .lm-card-action {
    width: 28px;
    height: 28px;
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--lm-text);
    background: color-mix(in srgb, var(--lm-panel) 86%, transparent);
    box-shadow: inset 0 0 0 1px var(--lm-line);
  }
  .lm-card-action:hover {
    background: var(--lm-raise);
    color: var(--lm-ink);
  }
  .lm-card-action-danger:hover {
    color: var(--lm-bad);
  }
  .lm-modcard-rename {
    height: 32px;
    padding: 0 10px;
    font-size: 13px;
    background: var(--lm-canvas);
  }
  .lm-modcard-confirm {
    padding: 18px 14px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    text-align: center;
  }
  .lm-modcard-confirm p {
    font-size: 13px;
    color: var(--lm-text);
  }
  .lm-modcard-confirm-actions {
    display: flex;
    gap: 7px;
    justify-content: center;
  }
  .lm-modcard-confirm-actions .lm-outline,
  .lm-modcard-confirm-actions .lm-solid {
    height: 32px;
  }
</style>
