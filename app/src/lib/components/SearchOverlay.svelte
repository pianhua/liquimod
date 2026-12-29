<script lang="ts">
  import type { GameId } from "$lib/games";
  import { tick } from "svelte";
  import PortraitImage from "./PortraitImage.svelte";
  import type { CategoryDto, CharacterSummary, ModIndexDto, WeaponSummary } from "$lib/api";
  import type { EnabledFilter, View } from "$lib/view";
  import { currentTags } from "$lib/tagStore.svelte";
  import { emptyConditions, matchesConditions } from "$lib/tags";
  import TagFilter from "./TagFilter.svelte";
  import ActiveFilters from "./ActiveFilters.svelte";
  import EnabledFilterChips from "./EnabledFilterChips.svelte";
  import {
    buildSearchResults,
    SEARCH_SCOPES,
    searchHeading,
    type SearchAction,
    type SearchIconKey,
    type SearchResult,
    type SearchScope,
  } from "$lib/search";
  import {
    IconSearch,
    IconChevronRight,
    IconUser,
    IconPackage,
    IconFolder,
    IconHome,
    IconHeart,
    IconSettings,
    IconShieldCheck,
    IconSun,
    IconRefresh,
    IconSword,
  } from "$lib/components/icons";

  let {
    open = $bindable(false),
    game = "hsr",
    characters = [],
    weapons = [],
    categories = [],
    mods = [],
    actions = [],
    loading = false,
    loadError = "",
    onretry,
    onnavigate = () => {},
  }: {
    open?: boolean;
    game?: GameId;
    characters?: CharacterSummary[];
    weapons?: WeaponSummary[];
    categories?: CategoryDto[];
    mods?: ModIndexDto[];
    actions?: SearchAction[];
    loading?: boolean;
    loadError?: string;
    onretry?: () => void;
    onnavigate?: (view: View, filter?: string) => void;
  } = $props();

  const iconMap: Record<SearchIconKey, typeof IconSearch> = {
    character: IconUser,
    weapon: IconSword,
    mod: IconPackage,
    category: IconFolder,
    home: IconHome,
    favorite: IconHeart,
    settings: IconSettings,
    diagnostics: IconShieldCheck,
    theme: IconSun,
    rescan: IconRefresh,
  };

  let el = $state<HTMLDialogElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);
  let resultList = $state<HTMLDivElement>();
  let query = $state("");
  let scope = $state<SearchScope>("all");
  const tagStore = currentTags();
  let filterMenu = $state<ReturnType<typeof TagFilter>>();
  let conditions = $state.raw(emptyConditions());
  let enabledFilter = $state<EnabledFilter>("all");
  let activeIndex = $state(0);
  let restoreEl: HTMLElement | null = null;
  let skipRestore = false;

  const filtered = $derived(scope !== "mod" ? mods : mods.filter((mod) =>
    (enabledFilter === "all" || mod.enabled === (enabledFilter === "on")) &&
    matchesConditions(mod, conditions, tagStore?.byMod.get(mod.id) ?? [])));
  const matches = $derived(buildSearchResults({
    query, scope, characters, weapons, categories, mods: filtered, actions, byMod: tagStore?.byMod,
  }));
  const scopes = $derived.by(() => {
    if (!weapons.length) return SEARCH_SCOPES;
    const out = [...SEARCH_SCOPES];
    const idx = out.findIndex((s) => s.id === "mod");
    out.splice(idx >= 0 ? idx : out.length, 0, { id: "weapon" as const, label: "武器" });
    return out;
  });
  // 每次只渲染一页，符合标签条件的第 61 项之后仍可用鼠标与键盘访问。
  const pageSize = 60;
  const absoluteIndex = $derived(matches.length ? Math.min(activeIndex, matches.length - 1) : -1);
  const offset = $derived(Math.floor(Math.max(absoluteIndex, 0) / pageSize) * pageSize);
  const results = $derived(matches.slice(offset, offset + pageSize));
  const active = $derived(absoluteIndex - offset);
  const heading = $derived(searchHeading(scope, query));
  const status = $derived.by(() => {
    if (loading) return "正在载入 Mod 索引…";
    if (loadError) return "Mod 索引不可用";
    if (matches.length > pageSize) return `${offset + 1}–${offset + results.length} / ${matches.length} 项`;
    return `${matches.length} 项`;
  });

  $effect(() => {
    void conditions;
    void enabledFilter;
    resetSelection();
  });

  $effect(() => {
    if (!el) return;
    if (open && !el.open) {
      restoreEl = document.activeElement as HTMLElement | null;
      skipRestore = false;
      query = "";
      scope = "all";
      conditions = emptyConditions();
      enabledFilter = "all";
      resetSelection();
      el.showModal();
      void tick().then(() => {
        inputEl?.focus();
        inputEl?.select();
      });
    } else if (!open && el.open) {
      el.close();
    }
  });

  function closeOverlay(restore = true) {
    if (!restore) skipRestore = true;
    open = false;
  }

  function resetSelection() {
    activeIndex = 0;
    if (resultList) resultList.scrollTop = 0;
  }

  function handleClose() {
    // 原生 close 事件异步派发，快速重开后不能再关闭新一轮搜索或转移焦点。
    if (el?.open) return;
    open = false;
    if (skipRestore) {
      skipRestore = false;
    } else {
      const target = restoreEl?.isConnected && restoreEl !== document.body
        ? restoreEl
        : document.querySelector<HTMLElement>(".lm-search-all");
      target?.focus({ preventScroll: true });
    }
    restoreEl = null;
  }

  function move(delta: number) {
    if (!matches.length) return;
    activeIndex = (absoluteIndex + delta + matches.length) % matches.length;
    void tick().then(() => {
      const row = el?.querySelector<HTMLElement>(`[data-result-index="${active}"]`);
      row?.scrollIntoView?.({ block: "nearest" });
    });
  }

  function changePage(direction: number) {
    const next = offset + direction * pageSize;
    if (next < 0 || next >= matches.length) return;
    activeIndex = next;
    if (resultList) resultList.scrollTop = 0;
    inputEl?.focus({ preventScroll: true });
  }

  function activate(item: SearchResult) {
    closeOverlay(false);
    if (item.activation.kind === "run") {
      item.activation.run();
    } else {
      onnavigate(item.activation.view, item.activation.filter);
    }
  }

  function handleDialogKeydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (matches.length > pageSize && (e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      changePage(e.key === "PageDown" ? 1 : -1);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!results.length) return;
      e.preventDefault();
      move(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.key === "Enter" && e.target === inputEl) {
      const item = results[active];
      if (item) {
        e.preventDefault();
        activate(item);
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      closeOverlay();
    }
  }

  function handleBackdrop(e: MouseEvent) {
    if (e.target === el) closeOverlay();
  }
</script>

<dialog
  class="lm-cmdk"
  bind:this={el}
  aria-label="全局搜索"
  onclose={handleClose}
  oncancel={(e) => {
    e.preventDefault();
    closeOverlay();
  }}
  onkeydown={handleDialogKeydown}
  onclick={handleBackdrop}
>
  <div class="lm-cmdk-box">
    <div class="lm-cmdk-head">
      <IconSearch size={17} />
      <input
        bind:this={inputEl}
        bind:value={query}
        type="text"
        role="combobox"
        aria-label="全局搜索"
        aria-expanded="true"
        aria-controls="lm-cmdk-results"
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `lm-cmdk-opt-${active}` : undefined}
        placeholder={scope === "mod" ? "搜索 Mod 名称、标签或所属角色…" :
          weapons.length ? "搜索角色、武器、Mod、标签、分类或操作…" : "搜索角色、Mod、标签、分类或操作…"}
        autocomplete="off"
        spellcheck="false"
        oninput={resetSelection}
      />
      <kbd>Esc</kbd>
    </div>
    <div class="lm-cmdk-statusline">
      {#if open && scope === "mod" && tagStore}
        <div class="mod-filters lm-filter-controls">
          <EnabledFilterChips bind:value={enabledFilter} />
          <TagFilter bind:this={filterMenu} {mods} bind:conditions />
        </div>
      {:else}
        <span>{heading}</span>
      {/if}
      <span class="lm-cmdk-status" aria-live="polite" class:lm-warn={!!loadError} title={loadError || undefined}>
        {status}
        {#if matches.length > pageSize && !loading && !loadError}
          <button class="turn previous" type="button" aria-label="上一页搜索结果" title="上一页 (Page Up)"
            disabled={!offset} onclick={() => changePage(-1)}><IconChevronRight size={14} /></button>
          <button class="turn" type="button" aria-label="下一页搜索结果" title="下一页 (Page Down)"
            disabled={offset + pageSize >= matches.length} onclick={() => changePage(1)}><IconChevronRight size={14} /></button>
        {/if}
        {#if loadError && !loading && onretry}
          <button
            type="button"
            class="retry"
            aria-label="重试加载 Mod 索引"
            onclick={() => {
              inputEl?.focus();
              onretry?.();
            }}
          ><IconRefresh />重试</button>
        {/if}
      </span>
    </div>
    {#if scope === "mod"}
      <div class="summary lm-filter-controls">
        <ActiveFilters bind:conditions onmore={() => filterMenu?.toggle()} onempty={() => inputEl?.focus()}
          onclear={() => { enabledFilter = "all"; query = ""; }} />
      </div>
    {/if}
    <div bind:this={resultList} class="lm-cmdk-results" id="lm-cmdk-results" role="listbox" aria-label="搜索结果">
      {#if results.length}
        {#each results as item, i (item.key)}
          {@const RowIcon = iconMap[item.icon]}
          <button
            type="button"
            role="option"
            id={`lm-cmdk-opt-${i}`}
            data-result-index={i}
            aria-posinset={offset + i + 1}
            aria-setsize={matches.length}
            aria-selected={i === active}
            tabindex="-1"
            class="lm-cmdk-row"
            class:lm-active={i === active}
            onmousedown={(e) => e.preventDefault()}
            onpointermove={() => (activeIndex = offset + i)}
            onclick={() => activate(item)}
          >
            <span class="lm-cmdk-icon" aria-hidden="true">
              {#if open && item.image && (item.kind === "character" || item.kind === "weapon")}
                <PortraitImage image={item.image} {game} kind={item.kind}>
                  <RowIcon size={16} />
                </PortraitImage>
              {:else}
                <RowIcon size={16} />
              {/if}
            </span>
            <span class="lm-cmdk-text">
              <b>{item.title}</b>
              <small title={item.subtitle}>{item.subtitle}</small>
            </span>
            <span
              class="lm-cmdk-meta"
              class:lm-accent={item.tone === "accent"}
              class:lm-warn={item.tone === "warn"}
            >{item.meta}</span>
          </button>
        {/each}
      {:else if loading}
        <p class="lm-cmdk-empty" role="status">正在载入 Mod 索引…</p>
      {:else if loadError && (scope === "mod" || scope === "all")}
        <p class="lm-cmdk-empty" role="status">
          暂时无法搜索 Mod
          <span>可重试加载索引，或继续搜索其他内容。</span>
        </p>
      {:else if scope === "mod" && (enabledFilter !== "all" || filtered.length !== mods.length)}
        <p class="lm-cmdk-empty" role="status">
          没有匹配的 Mod
          <button type="button" class="retry" onclick={() => {
            enabledFilter = "all";
            conditions = emptyConditions();
            query = "";
            inputEl?.focus();
          }}>清除筛选</button>
        </p>
      {:else}
        <p class="lm-cmdk-empty" role="status">
          没有匹配「{query.trim()}」的结果
          <span>试试{weapons.length ? "角色名、武器名、" : "角色名、"}Mod 名称，或“设置”“主题”等关键词。</span>
        </p>
      {/if}
    </div>
    <footer class="lm-cmdk-foot">
      <div class="lm-cmdk-scopes" role="group" aria-label="搜索范围">
        {#each scopes as s (s.id)}
          <button
            type="button"
            class="lm-cmdk-scope"
            class:lm-chosen={scope === s.id}
            aria-pressed={scope === s.id}
            onclick={() => {
              scope = s.id;
              conditions = emptyConditions();
              enabledFilter = "all";
              resetSelection();
              inputEl?.focus();
            }}
          >{s.label}</button>
        {/each}
      </div>
      <div class="lm-cmdk-hints" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
        <span><kbd>Enter</kbd> 打开</span>
        <span><kbd>Esc</kbd> 关闭</span>
      </div>
    </footer>
  </div>
</dialog>

<style>
  .lm-cmdk {
    width: min(640px, calc(100vw - 40px));
    max-width: none;
    margin: auto;
    padding: 0;
    border: 1px solid var(--lm-border);
    border-radius: 14px;
    background: var(--lm-raise);
    color: var(--lm-ink);
    box-shadow: var(--lm-shadow);
    overflow: hidden;
    font: 14px/1.45 "Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif;
  }
  .lm-cmdk::backdrop {
    background: var(--lm-veil);
    backdrop-filter: blur(4px);
  }
  .lm-cmdk-box {
    display: flex;
    flex-direction: column;
    max-height: min(560px, calc(100vh - 96px));
    min-height: 280px;
  }
  .lm-cmdk-head {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: none;
    padding: 14px 16px;
    border-bottom: 1px solid var(--lm-line);
    color: var(--lm-sub);
  }
  .lm-cmdk-head :global(svg) {
    width: 17px;
    height: 17px;
    color: var(--lm-sub);
  }
  .lm-cmdk-head input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--lm-ink);
    font: inherit;
    font-size: 15px;
  }
  .lm-cmdk-head input::placeholder {
    color: var(--lm-quiet);
  }
  .lm-cmdk kbd {
    font: 11px/1.4 "Segoe UI", sans-serif;
    white-space: nowrap;
    color: var(--lm-sub);
    border: 1px solid var(--lm-line);
    border-radius: 4px;
    padding: 0 5px;
  }
  .lm-cmdk-statusline {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex: none;
    padding: 8px 16px 4px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-cmdk-status {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
    font-variant-numeric: tabular-nums;
  }
  .turn { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 5px; cursor: pointer; }
  .turn:disabled { opacity: .45; cursor: default; }
  .turn:enabled:hover { background: var(--lm-hover); }
  .turn.previous :global(svg) { transform: rotate(180deg); }
  .turn + .turn { margin-left: -6px; }
  .mod-filters { height: 36px; display: flex; align-items: center; gap: 16px; }
  .mod-filters :global(.lm-elements) { gap: 16px; }
  .summary { padding: 0 16px; }
  .lm-cmdk-status.lm-warn {
    color: var(--lm-warn);
  }
  .retry {
    gap: 4px;
    padding-inline: 7px;
    min-height: 26px;
    border: 1px solid var(--lm-border);
    border-radius: 7px;
    color: var(--lm-accent);
  }
  .retry:hover { background: var(--lm-selected); }
  .retry :global(svg) { width: 14px; height: 14px; }
  .lm-cmdk-results {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: 1;
    min-height: 150px;
    overflow-y: auto;
    padding: 4px 8px 8px;
  }
  .lm-cmdk-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 46px;
    padding: 8px 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--lm-text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    white-space: normal;
  }
  .lm-cmdk-row.lm-active {
    background: var(--lm-selected);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lm-accent) 26%, transparent);
    color: var(--lm-ink);
  }
  .lm-cmdk-icon {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    overflow: hidden;
    flex: none;
    border-radius: 8px;
    background: var(--lm-panel);
    color: var(--lm-sub);
  }
  .lm-cmdk-row.lm-active .lm-cmdk-icon {
    background: var(--lm-raise);
    color: var(--lm-accent);
  }
  .lm-cmdk-icon :global(img) { width: 100%; height: 100%; object-fit: contain; }
  .lm-cmdk-text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    flex: 1;
    min-width: 0;
  }
  .lm-cmdk-text b {
    color: inherit;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-cmdk-text small {
    color: var(--lm-sub);
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-cmdk-meta {
    flex: none;
    font-size: 12px;
    color: var(--lm-sub);
    white-space: nowrap;
  }
  .lm-cmdk-meta.lm-accent {
    color: var(--lm-accent);
  }
  .lm-cmdk-meta.lm-warn {
    color: var(--lm-warn);
  }
  .lm-cmdk-empty {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin: 0;
    padding: 28px 16px;
    text-align: center;
    overflow-wrap: anywhere;
    font-size: 13px;
    color: var(--lm-sub);
  }
  .lm-cmdk-empty span {
    font-size: 12px;
    color: var(--lm-quiet);
  }
  .lm-cmdk-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    flex: none;
    padding: 8px 12px;
    border-top: 1px solid var(--lm-line);
  }
  .lm-cmdk-scopes {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .lm-cmdk-scope {
    height: 26px;
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--lm-sub);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .lm-cmdk-scope:hover {
    color: var(--lm-ink);
  }
  .lm-cmdk-scope.lm-chosen {
    background: var(--lm-control);
    color: var(--lm-ink);
    font-weight: 600;
  }
  .lm-cmdk-hints {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: auto;
    color: var(--lm-sub);
    font-size: 11px;
  }
  .lm-cmdk-hints span {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
  }
  .lm-cmdk-row:focus-visible,
  .lm-cmdk-scope:focus-visible {
    outline: 2px solid var(--lm-accent);
    outline-offset: -2px;
  }
  @media (max-width: 560px) {
    .lm-cmdk-hints {
      display: none;
    }
  }
</style>
