<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, type KeyReport, type LibraryIdentity } from "$lib/api";
  import { IconRefresh } from "$lib/components/icons";
  import type { ManagementStore } from "./store.svelte";
  import { keyHits, type KeyHit } from "./keys";

  let { store, scope, names }: {
    store: ManagementStore; scope: LibraryIdentity; names: ReadonlyMap<string, string>;
  } = $props();

  let report = $state.raw<KeyReport | null>(null);
  let search = $state("");
  let filter = $state("全部");
  let editing = $state.raw<KeyHit | null>(null);
  let alias = $state("");
  let input = $state<HTMLInputElement>();
  let previous: HTMLElement | null;
  let error = $state("");
  let notice = $state("");
  let limit = $state(80);
  let loading = $state(true);
  let list: HTMLDivElement;
  let generation = 0;

  const hits = $derived(keyHits(report, names));
  const filters = $derived([
    { name: "全部", count: hits.length },
    { name: "已启用", count: hits.filter((h) => h.row.enabled).length },
    { name: "同键", count: hits.filter((h) => h.shared).length },
  ]);
  const terms = $derived(search.trim().toLowerCase().split(/\s+/));
  const result = $derived(hits.filter((h) => terms.every((term) => h.text.includes(term)) &&
    (filter === "全部" || (filter === "已启用" ? h.row.enabled : h.shared))));
  const focused = $derived(store.seed[0]);

  async function scan() {
    const current = ++generation;
    loading = true;
    error = notice = "";
    try {
      const data = await api.scanLibraryKeys(scope);
      if (current !== generation) return;
      report = data;
      reset();
    } catch (e) {
      if (current === generation) error = String(e);
    } finally {
      if (current === generation) loading = false;
    }
  }
  function reset() {
    limit = 80;
    if (list) list.scrollTop = 0;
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
    if (!editing) return false;
    editing = null;
    error = "";
    void tick().then(() => previous?.focus({ preventScroll: true }));
    return true;
  }
  async function save() {
    if (!editing || store.busy || !report) return;
    const { row, key } = editing;
    const item = { section: key.section, key: key.key, alias: alias.trim() };
    store.busy = true;
    error = "";
    try {
      await api.editKeyAlias(scope, row.entry, item);
      report = { ...report, rows: report.rows.map((r) => r === row ? {
        ...r, keys: r.keys.map((k) => k.section === item.section && k.key === item.key ? { ...k, alias: item.alias } : k),
      } : r) };
      store.keyRevision++;
      notice = item.alias ? "别名已保存" : "已恢复原名";
      cancel();
    } catch (e) {
      error = String(e);
    } finally {
      store.busy = false;
    }
  }
  onMount(() => {
    void scan().then(() => {
      const one = hits.find((hit) => hit.row.entry.id === focused);
      if (one) search = one.row.entry.name;
    });
    return () => { generation++; };
  });
</script>

<div class="mg-toolbar">
  <input type="search" aria-label="检索按键" class="lm-field" placeholder="搜索角色、Mod、按键或别名"
    bind:value={search} oninput={reset} disabled={!!editing}
    onkeydown={(e) => {
      if (e.key === "Escape" && !e.isComposing && search) {
        e.preventDefault();
        search = "";
        reset();
      }
    }} />
  <div class="lm-segment" role="group" aria-label="按键筛选">
    {#each filters as f}
      <button type="button" class:lm-selected={filter === f.name} aria-pressed={filter === f.name}
        disabled={!!editing} onclick={() => { filter = f.name; reset(); }}>{f.name} {f.count}</button>
    {/each}
  </div>
  <button class="lm-icon" type="button" disabled={loading || !!editing} onclick={scan} title="重新读取按键" aria-label="重新读取按键"><IconRefresh /></button>
</div>
{#if error}<p role="alert">{error}</p>{/if}
{#if report && (report.partial || report.truncated)}
  <small class="mg-warn">结果不完整。{report.partial} 个来源离线或包含无法读取的内容。{report.truncated ? "已达扫描上限。" : ""}</small>
{/if}
<div class="mg-scroll" bind:this={list} inert={!!editing}>
  <div class="mg-head grid-line"><span>Mod / 角色</span><span>功能 / 段名</span><span>按键 / 回退</span><span>占用</span><span>操作</span></div>
  {#if loading}<p class="mg-empty" role="status">正在读取 INI 按键…</p>
  {:else}
    {#each result.slice(0, limit) as hit}
      {@const binding = hit.key}
      <div class="mg-row grid-line">
        <span class="mg-name">
          <strong title={hit.row.entry.name}>{hit.row.entry.name}</strong>
          <small>{hit.label} · {hit.row.enabled ? "已启用" : "已停用"}</small>
        </span>
        <span class="mg-name">
          <strong title={binding.comment ?? binding.section}>{binding.alias || binding.comment || binding.variable || binding.section}</strong>
          <small title={binding.section}>{binding.section}</small>
        </span>
        <span class="caps">
          <kbd title={binding.key}>{binding.formatted_key}</kbd>
          {#if binding.formatted_back}<kbd title={binding.back ?? undefined}>{binding.formatted_back}</kbd>{/if}
        </span>
        <span class:lm-warning={hit.active}>{hit.active ? "同时启用" : hit.shared ? "同键" : "独立"}</span>
        <button type="button" class="lm-plain" aria-label={"管理按键 " + hit.row.entry.name + " " + binding.section}
          onclick={(e) => edit(hit, e.currentTarget)}>详情</button>
      </div>
    {:else}
      <p class="mg-empty">{search || filter !== "全部" ? "没有匹配的按键" : "未读到可识别的按键"}</p>
    {/each}
    {#if result.length > limit}<button type="button" class="lm-plain mg-more" onclick={() => limit += 80}>显示更多</button>{/if}
  {/if}
</div>
{#if editing}
  {@const others = editing.others()}
  <form onsubmit={(e) => { e.preventDefault(); void save(); }}>
    <strong>{editing.row.entry.name} · [{editing.key.section}]</strong>
    <p>{editing.key.key}{editing.key.back ? " / " + editing.key.back : ""} {editing.key.variable ?? ""} {editing.key.comment ?? ""}</p>
    {#if others.length}<p class="mg-warn">同键 Mod · {others.map((o) => o.entry.name + (o.enabled ? "（已启用）" : "")).join("、")}</p>{/if}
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
  .caps { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
  .caps kbd { display: block; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lm-segment button[aria-pressed=true] { color: var(--lm-accent); background: var(--lm-panel); }
  form { padding: 0 2px 3px; max-height: 46%; overflow: auto; overflow-wrap: anywhere; }
  form .mg-toolbar { margin-top: 8px; }
  .mg-foot > small:last-child { margin-right: 0; }
</style>
