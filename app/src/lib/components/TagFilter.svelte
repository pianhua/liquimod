<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { notifyPopoverOpened, registerPopover } from "$lib/esc";
  import { menuOrigin } from "$lib/menuNavigation";
  import { currentTags } from "$lib/tagStore.svelte";
  import { currentManagement } from "$lib/management/store.svelte";
  import { emptyConditions, tagCounts, toggleId, type ModConditions } from "$lib/tags";
  import FilterSearch from "./FilterSearch.svelte";
  import { IconChevronDown, IconSliders } from "./icons";
  import SelectField from "./SelectField.svelte";

  let { mods, conditions = $bindable(), disabled = false, matched, onedittags }: {
    mods: { id: number }[];
    conditions: ModConditions;
    disabled?: boolean;
    matched?: number;
    onedittags?: () => void;
  } = $props();

  const store = currentTags();
  const management = currentManagement();
  const groupKeys = ["collection", "outfit"] as const;
  const relevant = $derived.by(() => {
    const ids = new Set(mods.map((m) => m.id));
    return management?.filters.filter((g) => g.mod_ids.some((id) => ids.has(id))) ?? [];
  });
  $effect(() => {
    if (!management?.ready || management.groupError) return;
    for (const key of groupKeys) {
      const selected = conditions[key];
      if (!selected) continue;
      const current = management.filters.find((g) => g.id === selected.id);
      if (current !== selected) conditions = { ...conditions, [key]: current };
    }
  });
  const sources = [["all", "全部"], ["managed", "托管"], ["external", "外部"]] as const;
  const matches = [["all", "全部满足"], ["any", "满足任一"]] as const;
  let anchor = $state<HTMLButtonElement>();
  let panel = $state<HTMLDivElement>();
  let search = $state<HTMLInputElement>();
  let open = $state(false);
  let query = $state("");
  const activeCount = $derived(conditions.tagIds.length + Number(conditions.untagged)
    + Number(conditions.favorite) + Number(conditions.source !== "all")
    + Number(!!conditions.collection) + Number(!!conditions.outfit));
  const counts = $derived(store && tagCounts(mods, store.byMod));
  const visible = $derived(store?.tags.filter((tag) => tag.name.toLowerCase().includes(query.trim().toLowerCase())) ?? []);

  // 重命名保留筛选，删除后只移除对应条件。读取失败时保留原选择。
  $effect(() => {
    if (!store?.ready || !conditions.tagIds.length) return;
    const ids = new Set(store.tags.map((tag) => tag.id));
    const tagIds = conditions.tagIds.filter((id) => ids.has(id));
    if (tagIds.length !== conditions.tagIds.length) conditions = { ...conditions, tagIds };
  });

  function close(restore = false) {
    open = false;
    query = "";
    if (restore) focusTrigger();
  }

  export function focusTrigger() {
    anchor?.focus({ preventScroll: true });
  }

  const dismiss = () => close();
  onDestroy(registerPopover(dismiss));

  export function toggle() {
    if (disabled) return;
    if (open) close(true);
    else {
      notifyPopoverOpened(dismiss);
      open = true;
    }
  }

  function changeTag(id: number) {
    conditions = { ...conditions, untagged: false, tagIds: toggleId(conditions.tagIds, id) };
  }

  $effect(() => {
    if (!open || !panel || !anchor || !search) return;
    const menu = panel;
    const trigger = anchor;
    if (menu.showPopover) {
      menu.popover = "manual";
      menu.showPopover();
    }
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const height = window.innerHeight;
      const below = height - rect.bottom - 16;
      // 高度不足时将整张面板上移，滚动只留给标签列表，底部操作始终可见。
      const limit = Math.min(484, height - 20);
      menu.style.maxHeight = Math.min(limit, Math.max(0, below)) + "px";
      if (menu.scrollHeight > menu.clientHeight) {
        menu.style.maxHeight = Math.min(limit, menu.scrollHeight + menu.offsetHeight - menu.clientHeight) + "px";
      }
      const width = menu.offsetWidth;
      const left = Math.max(10, Math.min(rect.left, innerWidth - width - 10));
      menu.style.left = left + "px";
      menu.style.setProperty("--lm-menu-origin", menuOrigin(rect, left, width, false));
      menu.style.top = Math.max(10, Math.min(rect.bottom + 6, height - menu.offsetHeight - 10)) + "px";
    };
    position();
    search.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    observer.observe(trigger);
    const host = trigger.closest("dialog");
    if (host) observer.observe(host);
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node) && !trigger.contains(event.target as Node)) close();
    };
    const keydown = (event: KeyboardEvent) => {
      event.stopPropagation();
      // 自定义外观的原生选择器会把按键发给 option。Esc 先交给它收起列表。
      if (event.isComposing || event.target instanceof HTMLOptionElement) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      } else if (event.key === "Enter" && event.target === search && store?.ready && query.trim()) {
        event.preventDefault();
        const exact = visible.find((tag) => tag.name.toLowerCase() === query.trim().toLowerCase());
        const candidate = exact ?? (visible.length === 1 ? visible[0] : null);
        if (candidate) changeTag(candidate.id);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const items = Array.from(menu.querySelectorAll<HTMLInputElement>(".options input"));
        if (event.target !== search && !items.includes(event.target as HTMLInputElement)) return;
        event.preventDefault();
        const index = items.indexOf(event.target as HTMLInputElement);
        const next = event.key === "ArrowDown" ? index + 1 : index === -1 ? items.length - 1 : index - 1;
        (items[next] ?? search)?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    menu.addEventListener("keydown", keydown);
    window.addEventListener("resize", position);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      menu.removeEventListener("keydown", keydown);
      window.removeEventListener("resize", position);
    };
  });

  function edit(action: () => void) {
    close(true);
    void tick().then(action);
  }
</script>

{#if store && counts}
  <button type="button" class="lm-plain lm-filter-trigger" class:active={activeCount > 0 || open} bind:this={anchor}
    aria-label={activeCount ? "标签筛选 " + activeCount + " 项条件" : "标签筛选"}
    title="标签、来源与喜爱筛选" aria-haspopup="dialog" aria-expanded={open}
    {disabled} onclick={toggle}>
    <IconSliders size={15} />
    <span>筛选</span>
    {#if activeCount}<b>{activeCount}</b>{:else}<span><IconChevronDown size={12} /></span>{/if}
  </button>
  {#if open}
    <div role="dialog" aria-label="组合筛选" class="lm-popover filter-panel" bind:this={panel}>
      <div class="panel-head">
        <b>组合筛选</b>
        <button type="button" class="link" onclick={() => edit(() => { store.dialog = { mode: "manage" }; })}>管理标签</button>
      </div>
      <div class="source">
        <span>来源</span>
        <div role="group" aria-label="Mod 来源" class="lm-segment">
          {#each sources as [key, label]}
            <button type="button" aria-pressed={conditions.source === key}
              onclick={() => conditions = { ...conditions, source: key }}>{label}</button>
          {/each}
        </div>
        <label><input type="checkbox" checked={conditions.favorite}
          onchange={() => conditions = { ...conditions, favorite: !conditions.favorite }} />仅看喜爱</label>
      </div>
      {#each groupKeys as key}
        {@const groups = relevant.filter((g) => !!g.character === (key === "outfit"))}
        {@const title = key === "outfit" ? "外观分区" : "Mod 合集"}
        {#if groups.length || conditions[key]}
          <div class="group-select">
            <span>{title}</span>
            <SelectField aria-label={title + "筛选"} value={conditions[key]?.id ?? ""}
              onchange={(e) => conditions = { ...conditions, [key]: groups.find((g) => g.id === Number(e.currentTarget.value)) }}>
              <option value="">全部</option>
              {#each groups as g (g.id)}
                <option value={g.id}>{g.name}{g.character && groups.some((a) => a.name === g.name && a.id !== g.id) ? " · " + g.character : ""}</option>
              {/each}
            </SelectField>
          </div>
        {/if}
      {/each}
      <div class="label-head">
        <b>标签</b>
        <div role="group" aria-label="多标签匹配" class="lm-segment">
          {#each matches as [key, label]}
            <button type="button" aria-pressed={conditions.match === key}
              onclick={() => conditions = { ...conditions, match: key }}>{label}</button>
          {/each}
        </div>
      </div>
      <div class="search">
        <FilterSearch label="搜索标签" bind:input={search} bind:value={query} />
      </div>
      <div class="options" style:--rows={store.tags.length + 1}>
        {#if store.error}
          <p role="alert">{store.error} <button type="button" class="link" disabled={store.loading} onclick={() => store.reload()}>重试</button></p>
        {:else if !store.ready}
          <p role="status">正在读取标签…</p>
        {:else}
          {#if !query.trim()}
            <label>
              <input type="checkbox" checked={conditions.untagged}
                onchange={() => conditions = { ...conditions, tagIds: [], untagged: !conditions.untagged }} />
              <span>无标签</span><small aria-hidden="true">{counts.untagged}</small>
            </label>
          {/if}
          {#each visible as tag (tag.id)}
            <label>
              <input type="checkbox" checked={conditions.tagIds.includes(tag.id)} onchange={() => changeTag(tag.id)} />
              <span title={tag.name}>{tag.name}</span><small aria-hidden="true">{counts.counts.get(tag.id) ?? 0}</small>
            </label>
          {:else}
            <p>{query.trim() ? "未找到匹配的标签" : "还没有标签，可在「管理标签」中新建"}</p>
          {/each}
        {/if}
      </div>
      <div class="panel-foot">
        <button class="lm-plain" type="button" disabled={!activeCount} onclick={() => conditions = emptyConditions()}>重置</button>
        {#if onedittags}
          <button type="button" class="link" disabled={!matched} onclick={() => onedittags && edit(onedittags)}>
            为结果编辑标签
          </button>
        {/if}
        <button class="lm-primary" type="button" onclick={() => close(true)}>
          {matched === undefined ? "完成" : "查看 " + matched + " 项"}
        </button>
      </div>
    </div>
  {/if}
{/if}

<style>
  .lm-filter-trigger { height: 30px; gap: 5px; padding-inline: 8px; color: var(--lm-sub); flex: none; }
  .lm-filter-trigger.active { color: var(--lm-accent); background: var(--lm-selected); }
  .lm-filter-trigger span { display: inline-flex; }
  .lm-filter-trigger b { font-variant-numeric: tabular-nums; font-size: 12px; }
  @container mod-filters (max-width: 500px) {
    .lm-filter-trigger { padding-inline: 6px; }
    .lm-filter-trigger span { display: none; }
  }
  .filter-panel {
    display: flex; flex-direction: column; padding: 12px 16px 0; font-size: 13px;
    width: 344px; max-width: calc(100vw - 20px); overflow: auto; overscroll-behavior: contain;
  }
  .panel-head, .label-head, .panel-foot, label, .search {
    display: flex; align-items: center; gap: 8px; flex: none;
  }
  .panel-head, .label-head { justify-content: space-between; }
  .panel-head b { font-size: 15px; }
  .link { color: var(--lm-accent); font-size: 12px; height: 28px; }
  .link:hover { text-decoration: underline; }
  .source, .group-select {
    display: grid; grid-template-columns: 64px minmax(0, 1fr) auto; align-items: center; flex: none;
  }
  .source { padding-block: 10px 12px; border-bottom: 1px solid var(--lm-line); }
  .source .lm-segment { justify-self: start; }
  .group-select { padding-top: 8px; }
  .group-select :global(select) { grid-column: 2 / -1; height: 32px; padding-inline: 10px; }
  .label-head { padding-block: 12px 10px; }
  .filter-panel .lm-segment { height: 30px; padding: 2px; }
  .lm-segment button { font-size: 12px; padding-inline: 9px; }
  label { color: var(--lm-text); cursor: pointer; }
  .search { --lm-control-height: 32px; margin-bottom: 6px; }
  .options {
    --row-height: 34px;
    height: calc(var(--row-height) * var(--rows)); min-height: calc(var(--row-height) * 2);
    overflow-y: auto; overscroll-behavior: contain; margin-inline: -6px;
  }
  .options label { padding: 0 8px; height: var(--row-height); gap: 10px; border-radius: 6px; }
  .options label:hover, .options label:focus-within { background: var(--lm-hover); }
  .options label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .options small { margin-left: auto; font-variant-numeric: tabular-nums; font-size: 12px; }
  .options p { text-align: center; padding: 6px 8px; min-height: var(--row-height); line-height: 20px; font-size: 12px; color: var(--lm-sub); overflow-wrap: anywhere; }
  .panel-foot { padding: 10px 0; border-top: 1px solid var(--lm-line); margin-top: 6px; }
  .panel-foot button { height: 32px; border-radius: var(--lm-pill); }
  .panel-foot .lm-plain { margin-left: -8px; padding-inline: 8px; margin-right: auto; }
  @media (max-height: 680px) {
    .filter-panel { padding-top: 8px; }
    .source, .label-head, .panel-foot { padding-block: 8px; }
    .search { margin-bottom: 4px; }
    .panel-foot { margin-top: 4px; }
    .options { --row-height: 32px; }
  }
</style>
