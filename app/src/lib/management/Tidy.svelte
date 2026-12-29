<script lang="ts">
  import ToolEmpty from "./ToolEmpty.svelte";
  import { onDestroy } from "svelte";
  import { api, type LibraryIdentity, type TidyReport } from "$lib/api";
  import type { ManagementStore } from "./store.svelte";

  let { store, scope, names, gameRunning, onchanged }: {
    store: ManagementStore; scope: LibraryIdentity; gameRunning: boolean;
    names: ReadonlyMap<string, string>; onchanged: () => Promise<void>;
  } = $props();

  let report = $state.raw<TidyReport | null>(null);
  let pending = $state(false);
  let error = $state("");
  let status = $state("");
  let confirming = $state(false);
  let selected = $state.raw<number[]>([]);
  let notices = $state(false);
  let stop = $state(false);
  let seq = 0;
  const ids = $derived(new Set(selected));
  const chosen = $derived(report?.suggestions.filter((s) => !s.blocked && ids.has(s.change.entry.id)) ?? []);
  const eligible = $derived(report?.suggestions.filter((s) => !s.blocked).map((s) => s.change.entry.id) ?? []);
  const show = (name: string) => names.get(name) ?? name;

  async function scan() {
    const request = ++seq;
    selected = [];
    pending = true;
    error = status = "";
    report = null;
    notices = false;
    try {
      const res = await api.reviewLibrary(scope);
      if (request === seq) report = res;
    } catch (e) {
      if (request === seq) error = String(e);
    } finally {
      if (request === seq) pending = false;
    }
  }
  onDestroy(() => { seq++; stop = true; });

  export function cancel() {
    if (!confirming) return false;
    confirming = false;
    return true;
  }

  async function apply() {
    if (!report || !chosen.length || !confirming || gameRunning || store.busy) return;
    store.busy = true;
    error = "";
    stop = false;
    const queue = chosen;
    const done = new Set<number>();
    const failures: string[] = [];
    try {
      for (const { change } of queue) {
        if (stop || gameRunning || store.scope !== scope) break;
        status = "正在核对 " + change.entry.name;
        try {
          await api.applyPlacement(scope, change);
          done.add(change.entry.id);
        } catch (e) {
          failures.push(change.entry.name + " · " + String(e));
        }
      }
      if (scope !== store.scope) return;
      const skipped = queue.length - done.size - failures.length;
      status = "已移动 " + done.size + " 项" + (skipped ? "，已停止 " + skipped + " 项" : "");
      error = failures.length ? failures.length + " 项失败，" + failures.join("、") : "";
      report = { ...report, suggestions: report.suggestions.filter((s) => !done.has(s.change.entry.id)) };
      selected = [];
      confirming = false;
      if (done.size) await onchanged();
    } finally {
      if (scope === store.scope) store.busy = false;
    }
  }
</script>

{#if gameRunning}<p class="mg-warn">游戏运行中，只能查看分析结果。</p>{/if}
{#if confirming}
  <p class="mg-warn">将移动以下 {chosen.length} 个托管目录，原角色的外观分区关联会解除。标签、合集和启停状态保持原样。</p>
{:else}
  <div class="mg-toolbar">
    {#if report}
      <div class="lm-segment" role="group" aria-label="整理结果">
        <button type="button" aria-pressed={!notices} onclick={() => notices = false}>归属建议 {report.suggestions.length}</button>
        <button type="button" aria-pressed={notices} onclick={() => notices = true}>需核对 {report.notices.length + report.omitted}</button>
      </div>
      <small>已检查 {report.reviewed} 项 · 跳过外部 {report.external} 项</small>
    {/if}
    <button type="button" class="lm-outline" disabled={pending} onclick={scan}>{pending ? "正在分析…" : report ? "重新分析" : "分析仓库"}</button>
  </div>
{/if}
<div class="mg-scroll">
  {#if !report}
    {#if pending}<p class="mg-empty" role="status">正在检查托管目录，关闭窗口不会移动文件</p>
    {:else}<ToolEmpty section="tidy" title="检查角色归属" hint="点击「分析仓库」查看疑似错放的 Mod 和散落文件" />{/if}
  {:else if notices}
    {#each report.notices as item}
      <div class="mg-row notice">
        <span>{item.path}</span><small>{item.reason}</small>
      </div>
    {:else}<p class="mg-empty">没有其他需要核对的文件</p>{/each}
    {#if report.omitted}<p>另外 {report.omitted} 项未展开</p>{/if}
  {:else}
    <div class="mg-head row"><span>Mod / 匹配依据</span><span>当前归属</span><span>建议归属</span></div>
    {#each confirming ? chosen : report.suggestions as s (s.change.entry.id)}
      {@const entry = s.change.entry}
      <label class="mg-row row">
        <input type="checkbox" aria-label={"整理 " + entry.name} disabled={confirming || !!s.blocked || gameRunning}
          checked={ids.has(entry.id)} onchange={() => selected = ids.has(entry.id) ? selected.filter((id) => id !== entry.id) : [...selected, entry.id]} />
        <span class="mg-name">
          <strong title={entry.name}>{entry.name}</strong>
          <small title={s.keyword}>匹配「{s.keyword}」</small>
        </span>
        <span class="mg-cut">{show(entry.character)}</span>
        <span class="mg-cut lm-enabled">{show(s.change.destination)}</span>
        {#if s.blocked}<small class="mg-warn">{s.blocked}</small>{/if}
      </label>
    {:else}<p class="mg-empty">当前没有需要调整的角色归属</p>{/each}
  {/if}
</div>
{#if status}<p class="mg-status" role="status">{status}</p>{/if}
{#if error}<p role="alert">{error}</p>{/if}
{#if report && !notices && eligible.length}
  <div class="mg-foot">
    <small>已选 {chosen.length} 项</small>
    {#if store.busy}
      <button class="lm-outline" type="button" disabled={stop} onclick={() => stop = true}>停止后续移动</button>
    {:else if confirming}
      <button class="lm-outline" type="button" onclick={cancel}>取消</button>
      <button class="lm-primary" type="button" disabled={gameRunning} onclick={apply}>确认移动</button>
    {:else}
      <button class="lm-plain" type="button" disabled={gameRunning}
        onclick={() => selected = chosen.length === eligible.length ? [] : eligible}>{chosen.length === eligible.length ? "取消全选" : "全选可移动项"}</button>
      <button class="lm-primary" type="button" disabled={!chosen.length || gameRunning} onclick={() => confirming = true}>核对移动</button>
    {/if}
  </div>
{/if}

<style>
  .mg-toolbar > button { margin-left: auto; }
  .row { display: grid; grid-template-columns: 16px 1fr 20% 20%; align-items: center; gap: 6px 12px; }
  .mg-head span:first-child { grid-column: 2; }
  .row .mg-warn { grid-column: 2 / -1; }
  .notice { display: grid; grid-template-columns: 1fr 42%; gap: 16px; }
</style>
