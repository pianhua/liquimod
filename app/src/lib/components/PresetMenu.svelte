<script lang="ts">
  import { api, type PresetDto } from "$lib/api";
  import { currentLibrary } from "$lib/libraryContext";
  import { currentManagement } from "$lib/management/store.svelte";
  import { toast, toastError } from "$lib/toast.svelte";
  import { pushEscHandler, registerPopover, notifyPopoverOpened } from "$lib/esc";
  import { cardNavigation } from "$lib/gridNavigation";
  import { IconBookmark, IconClose, IconSearch, IconTrash } from "$lib/components/icons";
  import Dialog from "./Dialog.svelte";
  import PresetPreview from "./PresetPreview.svelte";

  let {
    onapplied,
    block = false,
    applyDisabled = false,
  }: {
    onapplied: () => void;
    block?: boolean;
    applyDisabled?: boolean;
  } = $props();

  let open = $state(false);
  const library = currentLibrary();
  const management = currentManagement();
  let openedFor = $state(library?.identity);
  let loadSeq = 0;
  let loading = $state(false);
  let loadError = $state("");
  let presets = $state<PresetDto[]>([]);
  // 菜单可完整显示五行，短列表保留紧凑布局。搜索和保存草稿互相独立。
  const searchable = $derived(presets.length > 5);
  const searchHint = $props.id();
  let search = $state<HTMLInputElement>();
  let list = $state<HTMLDivElement>();
  let query = $state("");
  const term = $derived(searchable ? query.trim().toLowerCase() : "");
  const matches = $derived(term ? presets.filter((p) => p.name.toLowerCase().includes(term)) : presets);
  let previewTarget = $state<PresetDto | null>(null);
  let newName = $state("");
  const overwriting = $derived(presets.some((p) => p.name === newName.trim()));
  let busy = $state(false);
  let deleteTarget = $state<PresetDto | null>(null);
  let deleteConfirmOpen = $state(false);
  let trigger = $state<HTMLButtonElement>();

  const closeSelf = () => {
    open = false;
    query = "";
    loadSeq++;
    previewTarget = null;
    deleteConfirmOpen = false;
    deleteTarget = null;
  };

  function closeAndFocus() {
    closeSelf();
    trigger?.focus({ preventScroll: true });
  }

  function clearSearch() {
    query = "";
    search?.focus();
  }

  function searchKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Escape" && query) {
      event.preventDefault();
      clearSearch();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      list?.querySelector<HTMLButtonElement>(".lm-preset-preview:enabled")?.focus();
    }
  }

  $effect(() => {
    void term;
    if (list) list.scrollTop = 0;
  });

  $effect(() => {
    return registerPopover(closeSelf);
  });

  $effect(() => {
    if (openedFor !== library?.identity) {
      closeSelf();
      newName = "";
      presets = [];
      openedFor = library?.identity;
    }
  });

  $effect(() => {
    if (open) {
      notifyPopoverOpened(closeSelf);
      return pushEscHandler(() => {
        if (previewTarget || deleteConfirmOpen) return true;
        closeAndFocus();
        return true;
      });
    }
  });

  async function load() {
    if (!open) return;
    const seq = ++loadSeq;
    loading = true;
    loadError = "";
    try {
      const result = await api.listPresets();
      if (seq === loadSeq) {
        presets = result;
        if (!searchable) query = "";
      }
    } catch (e) {
      if (seq === loadSeq) loadError = String(e) || "无法读取预设";
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  function toggleOpen() {
    if (open) return closeSelf();
    open = true;
    presets = [];
    void load();
  }

  async function save() {
    const name = newName.trim();
    if (!name || busy || loading) return;
    busy = true;
    try {
      await api.savePreset(name);
      newName = "";
      await load();
      toast(`已保存预设「${name}」`);
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function apply(p: PresetDto) {
    if (busy || applyDisabled) return;
    busy = true;
    try {
      await api.applyPreset(p.id, p.name);
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
      closeAndFocus();
      onapplied(); // 成功与部分失败都刷新（后端可能已部分应用）
    }
  }

  function requestRemove(p: PresetDto) {
    if (busy) return;
    deleteTarget = p;
    deleteConfirmOpen = true;
  }

  async function remove(p: PresetDto) {
    if (busy) return;
    busy = true;
    try {
      await api.deletePreset(p.id);
      await load();
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
      deleteTarget = null;
    }
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (!e.isComposing && !e.defaultPrevented && e.key === "Escape" && open && !deleteConfirmOpen && !previewTarget) {
      e.stopPropagation();
      closeAndFocus();
    }
  }}
/>

{#snippet managePlans()}
  {#if management}
    <button type="button" class="manage-link" onclick={() => { closeAndFocus(); management.open("plans"); }}>预设管理</button>
  {/if}
{/snippet}

{#if library?.resourceOnly}
  <button type="button" class="lm-plain" onclick={() => management?.open("plans")}><IconBookmark size={15}/>预设清单</button>
{:else}
<div class="lm-preset">
  <button
    bind:this={trigger}
    type="button"
    class="lm-plain lm-preset-trigger"
    class:lm-preset-block={block}
    aria-label="预设"
    aria-expanded={open}
    onclick={toggleOpen}
  >
    <IconBookmark size={15} />
    <span>预设</span>
  </button>
  {#if open}
    <button
      type="button"
      class="lm-preset-backdrop"
      aria-label="关闭预设菜单"
      tabindex="-1"
      onclick={closeAndFocus}
    ></button>
    <div
      class="lm-popover lm-preset-pop"
      class:lm-preset-wide={searchable}
      class:lm-preset-pop-block={block}
      style:--lm-menu-origin={block ? "center bottom" : `calc(100% - ${(trigger?.offsetWidth ?? 0) / 2}px) top`}
    >
      <div class="lm-preset-head">
        {#if management && (!searchable || loadError)}
          {@render managePlans()}
        {:else}
          <span>Mod 预设</span>
        {/if}
        {#if !loading && !loadError}
          <small aria-live="polite" aria-atomic="true">
            {term ? `${matches.length} / ${presets.length}` : presets.length} 个
          </small>
        {/if}
      </div>
      <p class="lm-preset-hint">{applyDisabled ? "游戏运行中，可预览，退出后可应用" : "应用会同步整个仓库的启用状态"}</p>

      {#if searchable && !loadError}
        <div class="search-actions">
          <div class="lm-preset-search">
            <IconSearch />
            <input
              class="lm-field"
              type="search"
              placeholder="按名称搜索预设"
              aria-label="按名称搜索预设"
              aria-describedby={searchHint}
              autocomplete="off"
              bind:this={search}
              bind:value={query}
              onkeydown={searchKeydown}
            />
            <span class="sr-only" id={searchHint}>按向下方向键移到首项的预览按钮</span>
            {#if query}
              <button type="button" class="lm-icon" aria-label="清除预设名称搜索" onclick={clearSearch}>
                <IconClose />
              </button>
            {:else}
              <kbd aria-hidden="true">↓ 预览</kbd>
            {/if}
          </div>
          {@render managePlans()}
        </div>
      {/if}
      <div
        class="lm-preset-list"
        class:lm-preset-many={searchable && !loadError}
        bind:this={list}
        use:cardNavigation={".lm-preset-preview"}
      >
        {#if loadError}
          <div class="lm-preset-empty" role="alert">
            预设读取失败，{loadError}
            <button type="button" class="lm-outline" onclick={load}>重新加载</button>
          </div>
        {:else if loading}
          <div class="lm-preset-empty" role="status">正在读取预设…</div>
        {:else}
          {#each matches as p (p.id)}
            <div class="lm-preset-row">
              <button
                type="button"
                class="lm-option lm-preset-apply"
                disabled={busy || applyDisabled}
                aria-label={`${p.name} 应用预设`}
                title={applyDisabled ? "游戏运行期间暂不支持应用预设" : `应用预设 ${p.name}`}
                onclick={() => apply(p)}
              >
                <IconBookmark size={15} />
                <span class="lm-preset-name">{p.name}</span>
                <span class="lm-preset-action">应用</span>
              </button>
              <button
                type="button"
                class="lm-preset-preview"
                disabled={busy}
                aria-haspopup="dialog"
                aria-label={`预览预设 ${p.name}`}
                title={`查看「${p.name}」影响的 Mod`}
                onclick={() => (previewTarget = p)}
              >
                预览
              </button>
              <button
                type="button"
                class="lm-icon lm-preset-del"
                title="删除预设「{p.name}」"
                aria-label="删除预设 {p.name}"
                disabled={busy}
                onclick={(e) => {
                  e.stopPropagation();
                  requestRemove(p);
                }}
              >
                <IconTrash size={14} />
              </button>
            </div>
          {:else}
            <div class="lm-preset-empty">{term ? "没有匹配的预设" : "暂无预设，保存当前启用为预设"}</div>
          {/each}
        {/if}
      </div>

      <hr />

      <div class="lm-preset-save">
        <input
          bind:value={newName}
          placeholder="保存当前启用为预设…"
          aria-label="预设名称"
          class="lm-field lm-preset-input"
          onkeydown={(e) => !e.isComposing && e.key === "Enter" && save()}
        />
        <button
          type="button"
          class="lm-primary lm-preset-save-btn"
          disabled={!newName.trim() || busy || loading}
          onclick={save}
        >
          {overwriting ? "覆盖" : "保存"}
        </button>
      </div>
      {#if overwriting}
        <p role="status" class="lm-preset-hint lm-warning">保存会覆盖同名预设。</p>
      {/if}
    </div>
  {/if}
</div>
{/if}

{#if previewTarget}
  <PresetPreview
    preset={previewTarget}
    revision={library?.revision}
    onclose={() => (previewTarget = null)}
  />
{/if}

<Dialog
  bind:open={deleteConfirmOpen}
  title="删除预设"
  confirmLabel="删除预设"
  danger
  onconfirm={() => {
    if (deleteTarget) void remove(deleteTarget);
  }}
>
  {#if deleteTarget}
    <p>确定删除预设「{deleteTarget.name}」吗？</p>
    <p style="margin-top: 10px">删除后不会影响当前已启用的 Mod，但该预设无法恢复。</p>
  {/if}
</Dialog>

<style>
  .manage-link { font-size: 14px; font-weight: 600; color: var(--lm-accent); }
  .manage-link:hover { text-decoration: underline; }
  .lm-preset {
    position: relative;
    display: inline-flex;
  }
  :global(.lm-actions) .lm-preset {
    align-self: stretch;
    align-items: center;
  }
  .lm-preset-trigger {
    gap: 7px;
  }
  .lm-preset-trigger > :global(svg) {
    color: var(--lm-accent);
  }
  .lm-preset-block {
    width: 100%;
    justify-content: center;
  }
  .lm-preset-backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: transparent;
    cursor: default;
  }
  .lm-preset-pop {
    position: absolute;
    z-index: 50;
    top: 100%;
    right: 0;
    width: min(340px, 96vw);
    max-width: 96vw;
    padding: 9px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .lm-preset-wide { width: min(400px, 96vw); }
  .lm-preset-pop-block {
    top: auto;
    bottom: calc(100% + 6px);
    left: 0;
    right: 0;
    width: auto;
  }
  .lm-preset-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 7px 0;
    font-size: 14px;
    font-weight: 600;
  }
  .lm-preset-hint {
    margin: 1px 7px 5px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .search-actions { display: flex; align-items: center; gap: 10px; padding-right: 7px; }
  .search-actions .manage-link { font-size: 12px; flex: none; }
  .lm-preset-search {
    flex: 1;
    min-width: 0;
    position: relative;
    display: flex;
    align-items: center;
    margin: 0 0 4px;
    color: var(--lm-sub);
  }
  .lm-preset-search > :global(svg) { position: absolute; left: 10px; pointer-events: none; }
  .lm-preset-search input { height: 32px; padding: 0 36px 0 32px; border-radius: var(--lm-pill); font-size: 13px; }
  .lm-preset-search button { position: absolute; right: 2px; width: 28px; height: 28px; }
  .lm-preset-search kbd { position: absolute; right: 10px; pointer-events: none; }
  .lm-preset-many { height: 208px; }
  .lm-preset-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    max-height: 208px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .lm-preset-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .lm-preset-apply {
    flex: 1 1 auto;
    min-width: 0;
    padding: 8px 7px;
    white-space: nowrap;
  }
  .lm-preset-apply > :global(svg) {
    color: var(--lm-sub);
  }
  .lm-preset-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-preset-many .lm-preset-name {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .lm-preset-action {
    margin-left: auto;
    flex: none;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-preset-preview {
    border-radius: var(--lm-pill);
    height: 30px;
    padding: 0 10px;
    font-size: 12px;
    color: var(--lm-accent);
    background: color-mix(in srgb, var(--lm-accent) 8%, transparent);
  }
  .lm-preset-preview:hover { background: var(--lm-selected); }
  .lm-preset-del :global(svg) { width: 15px; height: 15px; }
  .lm-preset-del {
    width: 28px;
    height: 28px;
    color: var(--lm-sub);
    flex: none;
  }
  .lm-preset-del:not(:disabled):hover {
    color: var(--lm-bad);
    background: var(--lm-hover);
  }
  .lm-preset-empty {
    display: grid;
    justify-items: center;
    gap: 8px;
    overflow-wrap: anywhere;
    padding: 14px 8px;
    text-align: center;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-preset-save {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 0 0;
  }
  .lm-preset-input {
    height: 32px;
    min-width: 0;
    flex: 1;
    padding: 0 10px;
    background: var(--lm-canvas);
    font-size: 12px;
  }
  .lm-preset-save-btn {
    height: 32px;
    padding: 0 12px;
    flex: none;
  }
</style>
