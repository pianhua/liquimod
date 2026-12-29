<script lang="ts">
  import FilterSearch from "$lib/components/FilterSearch.svelte";
  import type { ModIndexDto } from "$lib/api";
  import { matchMod } from "./groups";
  import type { Resolved } from "./plans";

  let { rows, names, mods, onnext, oncancel }: {
    rows: Resolved[]; names: ReadonlyMap<string, string>; mods: ModIndexDto[];
    onnext: (ids: number[]) => void; oncancel: () => void;
  } = $props();

  let choices = $state.raw<(number | null)[]>([]);
  let reviewing = $state<number | null>(null);
  let term = $state("");
  let unresolvedOnly = $state(false);
  let limit = $state(60);
  const index = $derived(new Map(mods.map((m) => [m.id, m])));
  const matches = $derived(rows.map((row, i) => ({ ...row, i, id: i in choices ? choices[i] : row.match })));
  const used = $derived(new Set(matches.flatMap((m) => m.id ? [m.id] : [])));
  const pending = $derived(matches.filter((m) => m.id === null));
  const visible = $derived(unresolvedOnly ? pending : matches);
  const available = $derived(mods.filter((m) => (!used.has(m.id) || (reviewing !== null && matches[reviewing].id === m.id))
    && matchMod(m, term, names)));

  function assign(i: number, id: number) {
    const next = choices.slice();
    next[i] = id;
    choices = next;
    reviewing = null;
  }
  export function back() {
    if (reviewing === null) return false;
    reviewing = null;
    return true;
  }
</script>

{#if reviewing !== null}
  {@const item = matches[reviewing]}
  <div class="mg-toolbar">
    <span class="mg-cut">替换「{item.source.name}」</span>
    <FilterSearch label="搜索替换目标" placeholder="搜索本库 Mod" bind:value={term} />
  </div>
  <div class="mg-scroll">
    {#each available.slice(0, limit) as m (m.id)}
      <button type="button" class="mg-row target" onclick={() => assign(item.i, m.id)}>
        <span class="mg-cut">{m.name}</span>
        <small class="mg-cut">{names.get(m.character) ?? m.character}</small>
      </button>
    {:else}<p class="mg-empty">没有匹配的可用项</p>{/each}
    {#if available.length > limit}<button class="lm-plain mg-more" type="button" onclick={() => limit += 60}>显示更多</button>{/if}
  </div>
  <div class="mg-foot"><button type="button" class="lm-outline" onclick={back}>返回核对</button></div>
{:else}
  <div class="mg-toolbar">
    <strong>导入核对 · {used.size} / {rows.length} 已匹配</strong>
    <button type="button" class="lm-plain" aria-pressed={unresolvedOnly} class:lm-enabled={unresolvedOnly}
      onclick={() => unresolvedOnly = !unresolvedOnly}>只看待处理 {pending.length}</button>
  </div>
  <div class="mg-scroll">
    <div class="mapping mg-head"><span>预设文件</span><span>当前仓库</span><span>操作</span></div>
    {#each visible.slice(0, limit) as row (row.i)}
      {@const dst = row.id ? index.get(row.id) : null}
      <div class="mg-row mapping">
        <div class="mg-name"><strong>{row.source.name}</strong><small>{names.get(row.source.character) ?? row.source.character}</small></div>
        <div class="mg-name">
          {#if dst}<strong>{dst.name}</strong><small>{names.get(dst.character) ?? dst.character}</small>
          {:else}<small class:lm-warnText={row.id === null}>{row.id === null ? row.reason : "已跳过"}</small>{/if}
        </div>
        <button type="button" class="lm-outline" onclick={() => { reviewing = row.i; term = ""; }}>指定</button>
        <button type="button" class="lm-plain" disabled={row.id === 0} onclick={() => assign(row.i, 0)}>跳过</button>
      </div>
    {:else}<p class="mg-empty">{rows.length ? "没有待处理的成员" : "此文件是空预设，应用后将全部停用"}</p>{/each}
    {#if visible.length > limit}<button class="lm-plain mg-more" type="button" onclick={() => limit += 60}>显示更多</button>{/if}
  </div>
  <div class="mg-foot">
    <small>{pending.length ? "请逐项指定或跳过未匹配项" : "下一步可编辑成员，保存后不会自动应用"}</small>
    <button type="button" class="lm-outline" onclick={oncancel}>取消</button>
    <button type="button" class="lm-primary" disabled={pending.length > 0 || (!!rows.length && !used.size)}
      onclick={() => onnext([...used])}>继续编辑</button>
  </div>
{/if}

<style>
  .mapping, .target { display: grid; gap: 8px; align-items: center; grid-template-columns: 1fr 1fr 54px 54px; }
  .mapping button { height: 30px; }
  .mapping.mg-head span:last-child { grid-column: 3 / 5; padding-left: 12px; }
  .target { width: 100%; text-align: left; grid-template-columns: 1fr 32%; }
</style>
