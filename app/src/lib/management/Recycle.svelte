<script lang="ts">
  import ToolEmpty from "./ToolEmpty.svelte";
  import { onMount, tick } from "svelte";
  import { api, type BinItem, type LibraryIdentity } from "$lib/api";
  import { IconTrash, IconRefresh } from "$lib/components/icons";
  import FilterSearch from "$lib/components/FilterSearch.svelte";
  import type { ManagementStore } from "./store.svelte";

  let { store, scope, gameRunning, names, onchanged }: {
    store: ManagementStore; scope: LibraryIdentity; gameRunning: boolean;
    names: ReadonlyMap<string, string>; onchanged: () => Promise<void>;
  } = $props();

  let list = $state.raw<BinItem[]>([]);
  let pending = $state(true);
  let filter = $state("");
  let error = $state("");
  let status = $state("");
  let confirming = $state.raw<BinItem | null>(null);
  let typed = $state("");
  let input = $state<HTMLInputElement>();
  let search = $state<HTMLInputElement>();
  let seq = 0;
  const date = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const total = $derived(list.reduce((sum, row) => sum + Math.max(0, row.size_bytes), 0));
  const matching = $derived(list.filter((row) =>
    [row.character, names.get(row.character), row.name].some((v) => v?.toLowerCase().includes(filter.trim().toLowerCase()))));
  const disabled = $derived(gameRunning || store.busy || pending);

  function size(n: number) {
    if (n < 0) return "未知";
    const i = Math.min(4, Math.floor(Math.log2(Math.max(1, n)) / 10));
    return (n / 1024 ** i).toLocaleString("zh-CN", { maximumFractionDigits: 1 }) + " " + ["B", "KB", "MB", "GB", "TB"][i];
  }

  async function load() {
    const request = ++seq;
    pending = true;
    error = "";
    try {
      const rows = await api.listRecycled(scope);
      if (request === seq) list = rows;
    } catch (e) {
      if (request === seq) error = String(e);
    } finally {
      if (request === seq) pending = false;
    }
  }
  onMount(() => { void load(); return () => { seq++; }; });

  export function cancel(): boolean {
    if (!confirming) return false;
    confirming = null;
    typed = "";
    error = "";
    void tick().then(() => search?.focus());
    return true;
  }

  async function purgePrompt(row: BinItem) {
    typed = status = error = "";
    confirming = row;
    await tick();
    input?.focus();
  }

  async function perform(row: BinItem, purge = false) {
    if (disabled || (purge && (typed !== row.name || confirming?.token !== row.token))) return;
    store.busy = true;
    error = status = "";
    try {
      if (purge) await api.purgeRecycled(scope, row.token, typed);
      else await api.restoreRecycled(scope, row.token);
      if (scope !== store.scope) return;
      confirming = null;
      status = purge ? "已永久删除「" + row.name + "」" : "已恢复「" + row.name + "」，当前未启用";
      await Promise.all([load(), onchanged()]);
      await tick();
      search?.focus();
    } catch (e) {
      if (scope === store.scope) error = String(e);
    } finally {
      if (scope === store.scope) store.busy = false;
    }
  }
</script>

{#if gameRunning}<p class="mg-warn">游戏运行中，退出后可恢复或永久删除。</p>{/if}
{#if confirming}
  {@const target = confirming}
  <div class="mg-confirm">
    <h3>永久删除「{target.name}」？</h3>
    <p>将从本机删除回收站中的文件和元数据，共 {size(target.size_bytes)}。此操作无法撤销。</p>
    <label>输入完整的 Mod 名称确认
      <input class="lm-field" autocomplete="off" bind:this={input} bind:value={typed} disabled={store.busy} />
    </label>
    <div class="mg-actions">
      <button type="button" class="lm-outline" disabled={store.busy} onclick={cancel}>取消</button>
      <button type="button" class="lm-solid" disabled={disabled || typed !== target.name} onclick={() => perform(target, true)}>永久删除</button>
    </div>
  </div>
{:else}
  <div class="mg-toolbar">
    <FilterSearch label="搜索回收站" placeholder="搜索名称或角色" bind:input={search} bind:value={filter} />
    <small>{matching.length} / {list.length} 项 · 共 {size(total)}</small>
    <button class="lm-icon" type="button" aria-label="刷新回收站" title="刷新" disabled={pending || store.busy}
      onclick={() => { status = ""; void load(); }}><IconRefresh size={16}/></button>
  </div>
  <div class="mg-scroll">
    <div class="bin-grid mg-head"><span>Mod / 角色</span><span>卸载时间</span><span>大小</span><span>操作</span></div>
    {#each matching as row (row.token)}
      <div class="bin-grid mg-row">
        <div class="mg-name">
          <strong title={row.name}>{row.name}</strong>
          <small>{names.get(row.character) ?? row.character}</small>
        </div>
        <small>{date.format(row.deleted_at * 1000)}</small>
        <small>{size(row.size_bytes)}</small>
        <div class="mg-actions">
          <button type="button" class="lm-outline" disabled={disabled || !!row.problem} title={row.problem ?? "按原位置恢复，保持停用"}
            aria-label={"恢复 " + row.name} onclick={() => perform(row)}>恢复</button>
          <button type="button" class="lm-icon" disabled={disabled || !row.can_purge}
            aria-label={"永久删除 " + row.name} title="永久删除…" onclick={() => purgePrompt(row)}><IconTrash size={15}/></button>
        </div>
        {#if row.problem}<p class="mg-warn">{row.problem}</p>{/if}
      </div>
    {:else}
      {#if pending}<p class="mg-empty" role="status">正在读取…</p>
      {:else}<ToolEmpty section="bin" title={filter ? "没有匹配的记录" : "回收站为空"} />{/if}
    {/each}
  </div>
{/if}
{#if error}<p role="alert">{error}</p>{:else if store.busy || status}<p class="mg-status" role="status">{store.busy ? "正在核对文件，请稍候…" : status}</p>{/if}

<style>
  .bin-grid { display: grid; grid-template-columns: minmax(120px, 1fr) 148px 82px 100px; gap: 8px 12px; align-items: center; }
  .bin-grid .mg-warn { grid-column: 1 / -1; }
  .bin-grid > :nth-child(4) { justify-self: end; }
  .bin-grid .lm-icon:enabled:hover { color: var(--lm-bad); }
</style>
