<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, type KeyReport, type LibraryIdentity, type ModIndexDto } from "$lib/api";
  import { IconClose, IconRefresh, IconChevronRight } from "$lib/components/icons";
  import FilterSearch from "$lib/components/FilterSearch.svelte";
  import ToolEmpty from "./ToolEmpty.svelte";
  import type { ManagementStore } from "./store.svelte";
  import { chordId, keyHits, keyMatcher, type KeyHit } from "./keys";

  let { store, scope, names, onlocate }: {
    store: ManagementStore; scope: LibraryIdentity; names: ReadonlyMap<string, string>;
    onlocate: (mod: ModIndexDto) => void;
  } = $props();

  type Filter = "全部" | "已启用" | "同键" | "同时启用";
  type Drill = {
    id: string; label: string; count: number;
    search: string; filter: Filter; anchor: string; scrollTop: number; limit: number;
  };
  let report = $state.raw<KeyReport | null>(null);
  let search = $state("");
  let filter = $state<Filter>("全部");
  let selectedId = $state<number>();
  let drill = $state.raw<Drill | null>(null);
  let editing = $state.raw<KeyHit | null>(null);
  let alias = $state("");
  let input = $state<HTMLInputElement>();
  let searchInput = $state<HTMLInputElement>();
  let clearDrill = $state<HTMLButtonElement>();
  let previous: HTMLElement | null;
  let error = $state("");
  let notice = $state("");
  let limit = $state(80);
  let loading = $state(true);
  let list: HTMLDivElement;
  let generation = 0;

  const hits = $derived(keyHits(report, names));
  const selected = $derived(report?.rows.find((m) => m.entry.id === selectedId));
  const matches = $derived(keyMatcher(search));
  const candidates = $derived.by(() => {
    const chord = drill?.id;
    if (chord) return hits.filter((hit) => hit.combinations.includes(chord));
    if (selectedId !== undefined) return hits.filter((hit) => hit.row.entry.id === selectedId);
    return hits;
  });
  const matched = $derived(search.trim() ? candidates.filter(matches) : candidates);
  const missing = $derived(!drill && selectedId !== undefined && report && !selected);
  const active = (hit: KeyHit) => drill ? hit.statusFor(drill.id).active : hit.active;
  const shared = (hit: KeyHit) => drill ? hit.statusFor(drill.id).count > 1 : hit.shared;
  const filters = $derived([
    { name: "全部", count: matched.length },
    { name: "已启用", count: matched.filter((h) => h.row.enabled).length },
    { name: "同键", count: matched.filter(shared).length },
    { name: "同时启用", count: matched.filter(active).length },
  ] as const);
  const result = $derived(filter === "全部" ? matched : matched.filter((h) =>
    filter === "已启用" ? h.row.enabled : filter === "同键" ? shared(h) : active(h)));
  const others = $derived(editing?.others() ?? []);

  async function scan() {
    const current = ++generation;
    loading = true;
    error = notice = "";
    try {
      const data = await api.scanLibraryKeys(scope);
      if (current !== generation) return;
      report = data;
      if (drill) {
        const first = hits.find((h) => h.combinations.includes(drill!.id));
        drill = { ...drill, count: first?.statusFor(drill.id).count ?? 0 };
      }
      reset();
    } catch (e) {
      if (current === generation) error = String(e);
    } finally {
      if (current === generation) loading = false;
    }
  }
  function reset() {
    limit = 80;
    notice = "";
    if (list) list.scrollTop = 0;
  }
  function inspect(hit: KeyHit, label: string, anchor: string) {
    const id = chordId(label);
    if (id === drill?.id) { leaveDrill(); return; }
    drill = { id, label, count: hit.statusFor(id).count,
      search: drill?.search ?? search, filter: drill?.filter ?? filter, anchor: drill?.anchor ?? anchor,
      scrollTop: drill?.scrollTop ?? list.scrollTop, limit: drill?.limit ?? limit };
    search = "";
    filter = "全部";
    reset();
    void tick().then(() => clearDrill?.focus({ preventScroll: true }));
  }
  function returnFocus(target: HTMLElement | null) {
    void tick().then(() => (target?.isConnected ? target : searchInput)?.focus({ preventScroll: true }));
  }
  function leaveDrill() {
    if (!drill) return false;
    const last = drill;
    search = last.search;
    filter = last.filter;
    limit = last.limit;
    notice = "";
    drill = null;
    void tick().then(() => {
      if (!list) return;
      list.scrollTop = last.scrollTop;
      const trigger = list.querySelector<HTMLElement>(`[data-key-anchor="${last.anchor}"]`);
      (trigger ?? searchInput)?.focus({ preventScroll: true });
    });
    return true;
  }
  function locate({ row }: KeyHit) {
    onlocate({ ...row.entry, category_id: row.category_id, enabled: row.enabled, storage_kind: row.storage_kind });
  }
  async function edit(hit: KeyHit, trigger: HTMLElement) {
    previous = trigger;
    error = notice = "";
    editing = hit;
    alias = hit.key.alias ?? "";
    await tick();
    input?.focus();
    input?.select();
  }
  export function cancel() {
    if (!editing) return leaveDrill();
    editing = null;
    error = "";
    returnFocus(previous);
    return true;
  }
  async function save() {
    if (!editing || store.busy || !report) return;
    const current = generation;
    const { row, key } = editing;
    const item = { section: key.section, key: key.alias_key ?? key.key, alias: alias.trim() };
    store.busy = true;
    error = "";
    try {
      await api.editKeyAlias(scope, row.entry, item);
      if (current !== generation) return;
      report = { ...report, rows: report.rows.map((r) => r === row ? {
        ...r, keys: r.keys.map((k) => k.section === item.section && (k.alias_key ?? k.key) === item.key ? { ...k, alias: item.alias } : k),
      } : r) };
      store.keyRevision++;
      notice = item.alias ? "别名已保存" : "已恢复原名";
      cancel();
    } catch (e) {
      if (current === generation) error = String(e);
    } finally {
      if (current === generation) store.busy = false;
    }
  }
  onMount(() => {
    selectedId = store.seed[0];
    void scan();
    return () => { generation++; };
  });
</script>

<div class="mg-toolbar">
  <FilterSearch label="检索按键" placeholder="搜索 Mod、组合键或别名"
    bind:value={search} bind:input={searchInput} oninput={reset} disabled={!!editing} />
  <div class="lm-segment" role="group" aria-label="按键筛选">
    {#each filters as f}
      <button type="button" class:lm-selected={filter === f.name} aria-pressed={filter === f.name}
        disabled={!!editing} onclick={() => { filter = f.name; reset(); }}>{f.name} {f.count}</button>
    {/each}
  </div>
  <button class="lm-icon" type="button" disabled={loading || !!editing} onclick={scan} title="重新读取按键" aria-label="重新读取按键"><IconRefresh /></button>
</div>
{#if drill || selectedId !== undefined}
  <div class="key-scope">
    {#if drill}
      <button type="button" class="lm-plain scope-chip" disabled={!!editing} bind:this={clearDrill}
        aria-label="返回上次按键筛选" onclick={leaveDrill}>
        <span class="mg-cut">{drill.label}</span><IconClose size={13} />
      </button>
      <small>仓库内 {drill.count} 个 Mod 使用此键</small>
    {:else}
      <button type="button" class="lm-plain scope-chip" disabled={!!editing}
        aria-label="查看全部 Mod 的按键" onclick={() => { selectedId = undefined; reset(); returnFocus(null); }}>
        <span class="mg-cut">{selected?.entry.name || "当前 Mod"}</span><IconClose size={13} />
      </button>
      <small>仅看此 Mod</small>
    {/if}
  </div>
{/if}
{#if error}<p role="alert">{error}</p>{/if}
{#if report && (report.partial || report.truncated)}
  <small class="mg-warn">结果不完整。{report.partial ? report.partial + " 个来源未能完整读取。" : ""}{report.truncated ? "已达 12,000 条上限。" : ""}</small>
{/if}

{#snippet keycap(hit: KeyHit, label: string, raw: string, back: boolean)}
  {@const id = chordId(label)}
  {@const usage = hit.statusFor(id)}
  {@const anchor = hit.row.entry.id + "-" + hit.index + (back ? "-back" : "-key")}
  <button type="button" class="keycap" data-key-anchor={anchor} aria-pressed={id === drill?.id}
    title={raw + " · " + usage.count + " 个 Mod 使用，点击查看"}
    aria-label={"查看" + (back ? "回退键 " : "按键 ") + label + " 的占用 · " + hit.row.entry.name}
    onclick={() => inspect(hit, label, anchor)}>
    {#if back && !hit.forward}<small>回退</small>{/if}<kbd>{label}</kbd>
  </button>
{/snippet}

<div class="mg-scroll" bind:this={list} inert={!!editing}>
  <div class="mg-head grid-line"><span>Mod / 角色</span><span>功能 / 段名</span><span>按键 / 回退</span><span>占用</span><span>操作</span></div>
  {#if loading}<p class="mg-empty" role="status">正在读取 INI 按键…</p>
  {:else}
    {#each result.slice(0, limit) as hit (hit)}
      {@const binding = hit.key}
      {@const title = binding.alias || binding.comment || binding.variable || binding.section}
      <div class="mg-row grid-line">
        <button type="button" class="mg-name key-mod" aria-label={"定位 Mod " + hit.row.entry.name}
          title={"在仓库中查看 " + hit.row.entry.name} onclick={() => locate(hit)}>
          <strong><span class="mg-cut">{hit.row.entry.name}</span><IconChevronRight size={12} /></strong>
          <small>{hit.label} · {hit.row.enabled ? "已启用" : "已停用"}</small>
        </button>
        <span class="mg-name">
          <strong title={title}>{title}</strong>
          {#if title !== binding.section}<small title={binding.section}>{binding.section}</small>{/if}
        </span>
        <span class="caps">
          {#if hit.forward}{@render keycap(hit, hit.forward, binding.key, false)}{/if}
          {#if hit.back}{@render keycap(hit, hit.back, binding.back ?? "", true)}{/if}
        </span>
        <span class:lm-warning={active(hit)}>{active(hit) ? "同时启用" : shared(hit) ? "同键" : "独立"}</span>
        <button type="button" class="lm-plain" aria-label={"管理按键 " + hit.row.entry.name + " " + binding.section +
            " · " + [hit.forward, hit.back && "回退 " + hit.back].filter(Boolean).join("，")}
          onclick={(e) => edit(hit, e.currentTarget)}>详情</button>
      </div>
    {:else}
      {#if missing}
        <ToolEmpty section="keys" title="本次未读到此 Mod 的按键" hint="可重新读取，或移除上方的限定查看全部 Mod。" />
      {:else}
        <ToolEmpty section="keys" title={search || drill || selected || filter !== "全部" ? "没有匹配的按键" : "未读到可识别的按键"}
          hint={filter === "同时启用" && !search ? "没有找到同时启用且使用同一按键的 Mod。" : undefined} />
      {/if}
    {/each}
    {#if result.length > limit}<button type="button" class="lm-plain mg-more" onclick={() => limit += 80}>显示更多</button>{/if}
  {/if}
</div>
{#if editing}
  <form onsubmit={(e) => { e.preventDefault(); void save(); }}>
    <strong>{editing.row.entry.name} · [{editing.key.section}]</strong>
    <p>{editing.key.key}{editing.key.back ? "  回退 " + editing.key.back : ""} {editing.key.variable ?? ""} {editing.key.comment ?? ""}</p>
    {#if others.length}<p class="mg-warn">同键 Mod · {others.slice(0, 3).map((o) => o.entry.name + (o.enabled ? "（已启用）" : "")).join("、")}{others.length > 3 ? " 等 " + others.length + " 个" : ""}</p>{/if}
    <div class="mg-toolbar">
      <input class="lm-field" aria-label="按键别名" bind:this={input} maxlength="48" placeholder="输入本地别名，清空恢复原名" disabled={store.busy} bind:value={alias} />
      <button type="button" class="lm-plain" disabled={store.busy} onclick={cancel}>取消</button>
      <button type="submit" class="lm-primary" disabled={store.busy || alias.trim() === (editing.key.alias || "")}>保存别名</button>
    </div>
  </form>
{:else}
  <div class="mg-foot">
    <small role="status">{notice || ("已检查 " + (report?.checked ?? 0) + " 个 Mod · 显示 " + result.length + " 组按键")}</small>
    <small>同键受 INI 条件影响，仅供排查</small>
  </div>
{/if}

<style>
  .grid-line { display: grid; gap: 12px; align-items: center; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) minmax(0, .92fr) 58px 48px; }
  .grid-line > :last-child { padding: 0; text-align: center; }
  .key-mod { width: 100%; padding: 0; align-items: stretch; text-align: left; cursor: pointer; border-radius: var(--lm-r); }
  .key-mod strong { display: flex; gap: 4px; align-items: center; }
  .key-mod :global(svg) { color: var(--lm-sub); flex-shrink: 0; }
  .key-mod:is(:hover, :focus-visible) strong, .key-mod:is(:hover, :focus-visible) :global(svg) { color: var(--lm-accent); }
  .key-scope { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .key-scope .scope-chip { max-width: 58%; min-height: 26px; height: 26px; font-size: 12px; border-radius: var(--lm-pill); background: var(--lm-selected); color: var(--lm-accent); }
  .scope-chip :global(svg) { flex: none; }
  .caps { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
  .keycap { display: flex; max-width: 100%; justify-content: flex-start; gap: 5px; border-radius: 6px; cursor: pointer; }
  .keycap kbd { display: block; min-width: 0; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .keycap:is(:hover, :focus-visible, [aria-pressed="true"]) kbd { color: var(--lm-accent); border-color: currentColor; background: var(--lm-selected); }
  form { padding: 0 2px 3px; max-height: 46%; overflow: auto; overflow-wrap: anywhere; }
  form .mg-toolbar { margin-top: 8px; }
  .mg-foot > small:last-child { margin-right: 0; }
  .lm-segment button { white-space: nowrap; }
  @media (max-width: 960px) { .lm-segment button { padding-inline: 8px; } }
</style>
