<script lang="ts">
  import type { ModIndexDto } from "$lib/api";
  import { matchMod } from "./groups";

  let { mods, selected = $bindable(), names, occupied, disabled = false }: {
    mods: ModIndexDto[]; selected: number[]; names: ReadonlyMap<string, string>;
    occupied?: ReadonlyMap<number, string>; disabled?: boolean;
  } = $props();

  let filter = $state("");
  let only = $state(false);
  let limit = $state(80);
  let list = $state<HTMLDivElement>();
  const ids = $derived(new Set(selected));
  const visible = $derived(mods.filter((m) => (!only || ids.has(m.id)) && matchMod(m, filter, names)));
  const selectable = $derived(visible.filter((m) => !occupied?.has(m.id)));
  const all = $derived(selectable.length > 0 && selectable.every((m) => ids.has(m.id)));

  $effect(() => {
    void filter;
    void only;
    limit = 80;
    if (list) list.scrollTop = 0;
  });

  function toggle(id: number) {
    selected = ids.has(id) ? selected.filter((n) => n !== id) : [...selected, id];
  }
  function toggleVisible() {
    const set = new Set(selected);
    for (const mod of selectable) {
      if (all) set.delete(mod.id);
      else set.add(mod.id);
    }
    selected = [...set];
  }
</script>

<div class="mg-toolbar">
  <input class="lm-field" type="search" aria-label="搜索可选 Mod" placeholder="搜索名称或角色" bind:value={filter} />
  <button type="button" class="lm-plain" class:lm-enabled={only} aria-pressed={only} onclick={() => only = !only}>仅看已选 {selected.length}</button>
  <button type="button" class="lm-plain" disabled={disabled || !selectable.length}
    onclick={toggleVisible}>{all ? "取消全选" : "全选结果"} · {selectable.length}</button>
</div>
<div class="mg-scroll" bind:this={list}>
  <div class="mg-head choice"><span>Mod 名称</span><span>所属角色</span><span>状态</span></div>
  {#each visible.slice(0, limit) as m (m.id)}
    {@const other = occupied?.get(m.id)}
    <label class="mg-row choice" class:chosen={ids.has(m.id)} class:occupied={!!other}>
      <input type="checkbox" checked={ids.has(m.id)} disabled={!!other || disabled}
        aria-label={"选择 " + m.name} onchange={() => toggle(m.id)} />
      <span class="mg-cut" title={m.name}>{m.name}</span>
      <small class="mg-cut">{names.get(m.character) ?? m.character}</small>
      <small class="mg-cut" title={other ? "请先从原分区移除" : undefined}>
        {other ? "属于 " + other : m.enabled ? "已启用" : m.storage_kind === "external" ? "外部" : "未启用"}
      </small>
    </label>
  {:else}
    <p class="mg-empty">没有匹配的 Mod</p>
  {/each}
  {#if visible.length > limit}
    <button class="lm-plain mg-more" type="button" onclick={() => limit += 80}>显示更多 · 剩余 {visible.length - limit} 项</button>
  {/if}
</div>

<style>
  .choice { display: grid; grid-template-columns: 16px 1fr minmax(86px, 18%) minmax(80px, 16%); align-items: center; gap: 12px; cursor: pointer; }
  .choice.chosen { background: var(--lm-selected); }
  .choice.mg-head { cursor: default; }
  .choice.mg-head span:first-child { grid-column: 2; }
  .choice.mg-head span:last-child { text-align: right; }
  .choice.occupied { color: var(--lm-sub); cursor: default; }
  .choice:focus-within { outline: 1px solid var(--lm-accent); outline-offset: -1px; }
  .choice input { width: 15px; height: 15px; accent-color: var(--lm-accent); }
  .choice small:last-child { text-align: right; }
</style>
