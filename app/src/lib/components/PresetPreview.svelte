<script lang="ts">
  import { onMount } from "svelte";
  import { api, type PresetDto, type PresetPreviewDto } from "$lib/api";
  import { IconBookmark, IconClose, IconRefresh, IconSearch } from "$lib/components/icons";

  let {
    preset,
    revision = 0,
    onclose,
  }: {
    preset: PresetDto;
    revision?: number;
    onclose: () => void;
  } = $props();

  const labels = { enable: "将启用", disable: "将停用", unchanged: "保持启用" };
  const groups = ["enable", "disable", "unchanged"] as const;
  type Group = typeof groups[number];

  let dialog: HTMLDialogElement;
  let closing = false;
  let list = $state<HTMLElement>();
  let preview = $state.raw<PresetPreviewDto | null>(null);
  let error = $state("");
  let retry = $state(0);
  let filter = $state<Group | "all">("all");
  let query = $state("");
  const rows = $derived.by(() => {
    const data = preview;
    return data ? groups.flatMap((group) => data[group].map((mod) => ({ ...mod, group }))) : [];
  });
  const results = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((mod) =>
      (filter === "all" || mod.group === filter) &&
      (!q || [mod.name, mod.character, mod.category].some((text) => text?.toLowerCase().includes(q)))
    );
  });

  onMount(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      closing = true;
      if (dialog?.open) dialog.close();
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  });

  function dismiss() {
    if (closing) return;
    closing = true;
    // WebView2 可将原生 close 事件推迟到下一帧。立即交还 Esc，避免快速按键被已关闭的弹窗占用。
    if (dialog.open) dialog.close();
    onclose();
  }

  $effect(() => {
    const { id, name } = preset;
    void revision;
    void retry;
    let stale = false;
    preview = null;
    error = "";
    api.previewPreset(id, name).then(
      (data) => { if (!stale) preview = data; },
      (reason) => { if (!stale) error = String(reason) || "暂时无法读取预设"; },
    );
    return () => { stale = true; };
  });

  $effect(() => {
    void query;
    void filter;
    if (list) list.scrollTop = 0;
  });
</script>

<dialog
  class="lm-dialog lm-preset-dialog"
  aria-label={`预览预设 ${preset.name}`}
  bind:this={dialog}
  onclose={dismiss}
  oncancel={(event) => {
    event.preventDefault();
    dismiss();
  }}
>
  <header>
    <span class="lm-preset-mark"><IconBookmark /></span>
    <div class="lm-preview-title">
      <small>预设预览 · 当前仓库全部分类</small>
      <h2 title={preset.name}>{preset.name}</h2>
    </div>
    <button type="button" class="lm-icon" aria-label="关闭预览" onclick={dismiss}>
      <IconClose />
    </button>
  </header>

  {#if error}
    <div class="lm-preview-message" role="alert">
      <p>预览读取失败，{error}</p>
      <button type="button" class="lm-outline" onclick={() => retry++}><IconRefresh />重新加载</button>
    </div>
  {:else if !preview}
    <p class="lm-preview-message" role="status">正在比较整个仓库的启用状态…</p>
  {:else}
    {@const willClear = !preview.enable.length && !preview.unchanged.length && preview.disable.length > 0}
    {#if preview.missing || willClear}
      <div class="lm-preview-warning" role="status">
        {#if preview.missing}
          <div>预设中有 {preview.missing} 个 Mod 已不在仓库，应用时会跳过。</div>
        {/if}
        {#if willClear}
          <div>预设中没有可匹配的 Mod，应用将停用当前全部 {preview.disable.length} 个启用项。</div>
        {/if}
      </div>
    {/if}
    {#if !preview.enable.length && !preview.disable.length}
      <p class="lm-preview-same" role="status">
        {preview.missing ? "忽略缺失项后，没有需要调整的启用状态。" : "当前启用状态与预设一致，无需调整。"}
      </p>
    {/if}
    {#if rows.length}
      <div class="lm-preview-filters" role="group" aria-label="预设变更筛选">
        <button type="button" aria-pressed={filter === "all"} onclick={() => (filter = "all")}>
          全部 <b>{rows.length}</b>
        </button>
        {#each groups as group}
          <button type="button" aria-pressed={filter === group} onclick={() => (filter = group)}>
            {labels[group]} <b>{preview[group].length}</b>
          </button>
        {/each}
      </div>
      {#if rows.length > 6 || query}
        <div class="lm-preview-search">
          <IconSearch />
          <input
            class="lm-field"
            type="search"
            placeholder="搜索 Mod、角色、武器或分类"
            aria-label="搜索预设内容"
            bind:value={query}
          />
          {#if query}
            <button type="button" class="lm-icon" aria-label="清除预设搜索" onclick={() => (query = "")}>
              <IconClose />
            </button>
          {/if}
        </div>
      {/if}
      <span class="sr-only" role="status">当前显示 {results.length} 个 Mod</span>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        class="lm-preview-results"
        style:--lm-preview-rows={Math.min(rows.length, 7)}
        bind:this={list}
        role="region"
        aria-label="预设内容"
        tabindex="0"
      >
        {#if results.length}
          <ul>
            {#each results as mod}
              {@const source = [mod.character, mod.category].filter(Boolean).join(" · ")}
              <li>
                <span class="lm-impact" data-impact={mod.group}>{labels[mod.group]}</span>
                <span class="lm-impact-name" title={mod.name}>{mod.name}</span>
                <small title={source}>{source}</small>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="lm-preview-message">{query.trim() ? "没有匹配的 Mod" : "此分组没有 Mod"}</p>
        {/if}
      </div>
    {/if}
  {/if}

  <footer>
    <small>仅对比仓库索引，未检查外部源和部署条件。</small>
    <button type="button" class="lm-outline" onclick={dismiss}>返回预设</button>
  </footer>
</dialog>

<style>
  .lm-preset-dialog {
    width: min(584px, 94vw);
    max-height: 92vh;
    padding: 22px 24px 18px;
  }
  header { display: flex; align-items: center; gap: 12px; }
  .lm-preset-mark {
    display: grid;
    place-items: center;
    width: 42px;
    height: 42px;
    flex: none;
    color: var(--lm-accent);
    background: var(--lm-selected);
    border-radius: 13px;
  }
  .lm-preset-mark :global(svg) { width: 21px; height: 21px; }
  .lm-preview-title { flex: 1; min-width: 0; }
  .lm-preview-title small, .lm-preset-dialog footer small { font-size: 12px; }
  .lm-preview-title h2, .lm-impact-name, li small {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .lm-preview-message {
    display: grid;
    justify-items: center;
    text-align: center;
    gap: 12px;
    padding: 24px 12px;
  }
  .lm-preview-warning {
    color: var(--lm-warn);
    background: color-mix(in srgb, var(--lm-warn) 8%, transparent);
    border-radius: 10px;
    margin-bottom: 12px;
    font-size: 13px;
    padding: 9px 12px;
    line-height: 1.7;
  }
  .lm-preview-same { color: var(--lm-accent); margin-bottom: 12px; }
  .lm-preview-filters {
    display: grid;
    grid-template-columns: .85fr 1fr 1fr 1.15fr;
    gap: 4px;
    padding: 4px;
    border-radius: 11px;
    background: var(--lm-inset);
    border: 1px solid var(--lm-line);
  }
  .lm-preview-filters button {
    color: var(--lm-sub);
    border-radius: 8px;
    font-size: 13px;
    height: 32px;
  }
  .lm-preview-filters b { font-variant-numeric: tabular-nums; }
  .lm-preview-filters button:hover { color: var(--lm-ink); background: var(--lm-hover); }
  .lm-preview-filters button[aria-pressed=true] {
    background: var(--lm-raise);
    color: var(--lm-accent);
    box-shadow: 0 1px 4px #0002, inset 0 0 0 1px var(--lm-line);
  }
  .lm-preview-search { position: relative; margin-top: 10px; color: var(--lm-sub); }
  .lm-preview-search > :global(svg) { position: absolute; top: 10px; left: 11px; }
  .lm-preview-search .lm-field { padding-inline: 36px; height: 36px; }
  .lm-preview-search button { position: absolute; right: 2px; top: 1px; }
  .lm-preview-results {
    margin-top: 8px;
    /* 以完整清单计算高度，筛选和搜索时按钮位置保持不变。 */
    height: min(calc(var(--lm-preview-rows) * 48px), clamp(120px, 34vh, 316px));
    overflow-y: auto;
    overscroll-behavior: contain;
    border-radius: 8px;
  }
  .lm-preview-results:focus-visible { outline: 2px solid var(--lm-accent); outline-offset: -2px; }
  .lm-preview-results .lm-preview-message { padding-block: 12px; }
  ul { list-style: none; padding: 0; margin: 0; }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 48px;
    padding: 6px 8px;
    font-size: 13px;
    content-visibility: auto;
    contain-intrinsic-size: auto 48px;
  }
  li + li { border-top: 1px solid var(--lm-line); }
  li small { max-width: 38%; text-align: right; font-size: 12px; }
  .lm-impact-name { flex: 1; font-weight: 500; }
  .lm-impact {
    width: 68px;
    flex: none;
    text-align: center;
    border-radius: 7px;
    font-size: 12px;
    line-height: 25px;
    color: var(--lm-sub);
    background: var(--lm-hover);
  }
  .lm-impact[data-impact="enable"] { background: var(--lm-selected); color: var(--lm-accent); }
  .lm-impact[data-impact="disable"] {
    color: var(--lm-warn);
    background: color-mix(in srgb, var(--lm-warn) 10%, transparent);
  }
  .lm-preset-dialog footer {
    justify-content: space-between;
    align-items: center;
    border-top: 1px solid var(--lm-line);
    margin-top: 12px;
    padding-top: 15px;
  }
</style>
