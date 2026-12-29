<script lang="ts">
  import ToolEmpty from "./ToolEmpty.svelte";
  import { onMount, tick } from "svelte";
  import { api, type ModGroup, type GroupEdit, type LibraryIdentity, type ModIndexDto } from "$lib/api";
  import { IconChevronDown, IconPencil, IconTrash, IconLayers } from "$lib/components/icons";
  import SelectField from "$lib/components/SelectField.svelte";
  import FilterSearch from "$lib/components/FilterSearch.svelte";
  import ModPicker from "./ModPicker.svelte";
  import { groupNameError, versionSuggestions } from "./groups";
  import { asRef, type ManagementStore } from "./store.svelte";

  let { store, scope, outfits, mods, names, onlocate }: {
    store: ManagementStore; scope: LibraryIdentity; outfits: boolean; mods: ModIndexDto[];
    names: ReadonlyMap<string, string>; onlocate: (m: ModIndexDto) => void;
  } = $props();

  let editing = $state(false);
  let original = $state.raw<ModGroup | null>(null);
  let deleting = $state.raw<ModGroup | null>(null);
  let expanded = $state<number | null>(null);
  let name = $state("");
  let character = $state("");
  let selected = $state.raw<number[]>([]);
  let filter = $state("");
  let message = $state("");
  let error = $state("");
  let input = $state<HTMLInputElement>();
  let primary = $state<HTMLButtonElement>();

  const noun = $derived(outfits ? "分区" : "合集");
  const byId = $derived(new Map(mods.map((m) => [m.id, m])));
  const characters = $derived([...new Set(mods.map((m) => m.character))]);
  const filtered = $derived(store.groups.filter((g) => !!g.character === outfits &&
    [g.name, g.character, names.get(g.character), ...g.mod_ids.map((id) => byId.get(id)?.name)]
      .some((text) => text?.toLowerCase().includes(filter.trim().toLowerCase()))));
  const suggestions = $derived(outfits ? [] : versionSuggestions(mods, store.groups)
    .filter((s) => s.title.toLowerCase().includes(filter.trim().toLowerCase())));
  const available = $derived(outfits ? mods.filter((m) => m.character === character) : mods);
  const occupied = $derived(new Map(store.groups
    .filter((g) => outfits && g.character === character && g.id !== original?.id)
    .flatMap((g) => g.mod_ids.map((id) => [id, g.name] as const))));
  const problem = $derived(groupNameError(name, original, character, store.groups));
  const locked = $derived(store.busy || !store.ready || !!store.groupError);

  async function start(group: ModGroup | null = null, seed: number[] = [], title = "") {
    original = group;
    character = group?.character ?? (outfits ? byId.get(seed[0])?.character ?? characters[0] ?? "" : "");
    name = group?.name ?? title;
    selected = group?.mod_ids.slice() ?? seed.filter((id) => byId.has(id) &&
      (!outfits || (byId.get(id)?.character === character && !occupied.has(id))));
    error = message = "";
    editing = true;
    await tick();
    input?.focus();
  }

  onMount(() => {
    if (store.seed.length) {
      void start(null, store.seed);
      store.seed = [];
    }
  });

  export function cancel(): boolean {
    if (!editing && !deleting) return false;
    editing = false;
    original = deleting = null;
    error = "";
    void tick().then(() => primary?.focus());
    return true;
  }

  async function save(remove = false) {
    if (locked || (!remove && (problem || (!original && !selected.length)))) return;
    store.busy = true;
    error = message = "";
    try {
      const edit: GroupEdit = remove && deleting ? { kind: "delete", original: deleting } : {
        kind: "save", name: name.trim(), character, original,
        members: selected.map((id) => {
          const m = byId.get(id);
          if (!m) throw new Error("Mod 已变化，请重新打开");
          return asRef(m);
        }),
      };
      const result = await api.editGroup(scope, edit);
      if (scope !== store.scope) return;
      store.replace(result);
      message = remove ? "已解散" + noun + "，所有 Mod 均已保留" : "已保存「" + name.trim() + "」";
      expanded = remove ? null : result.find((g) => g.character === character && g.name === name.trim())?.id ?? null;
      filter = "";
      cancel();
    } catch (e) {
      error = String(e);
    } finally {
      if (scope === store.scope) store.busy = false;
    }
  }
</script>

{#if store.groupError}
  <p role="alert">{store.groupError} <button type="button" class="lm-plain" onclick={() => store.sync(scope)}>重试</button></p>
{:else if deleting}
  <div class="mg-confirm">
    <h3>解散{noun}「{deleting.name}」？</h3>
    <p>只解除与 {deleting.mod_ids.length} 个 Mod 的关联。所有文件、标签和启停状态保持原样。</p>
    <div class="mg-actions">
      <button class="lm-outline" type="button" disabled={locked} onclick={cancel}>取消</button>
      <button class="lm-solid" type="button" disabled={locked} onclick={() => save(true)}>确认解散</button>
    </div>
  </div>
{:else if editing}
  <div class="mg-toolbar">
    {#if outfits}
      <SelectField style="max-width: 200px" aria-label="分区所属角色" disabled={!!original || locked} value={character}
        onchange={(e) => { character = e.currentTarget.value; selected = []; }}>
        {#each characters.includes(character) ? characters : [character, ...characters] as key}
          <option value={key}>{names.get(key) ?? key}</option>
        {/each}
      </SelectField>
    {/if}
    <input class="lm-field" placeholder={noun + "名称"} aria-label={noun + "名称"} bind:value={name} bind:this={input} disabled={locked} />
  </div>
  <ModPicker mods={available} {names} bind:selected {occupied} disabled={locked} />
  <div class="mg-foot">
    <small class:lm-danger={!!name && !!problem}>{name && problem ? problem : "已选 " + selected.length + " 个 Mod"}</small>
    <button class="lm-outline" type="button" disabled={store.busy} onclick={cancel}>取消</button>
    <button class="lm-primary" type="button" disabled={locked || !!problem || (!original && !selected.length)}
      onclick={() => save()}>保存{noun}</button>
  </div>
{:else}
  <div class="mg-toolbar">
    <FilterSearch label={"搜索" + noun} bind:value={filter} placeholder={"搜索" + noun + "、名称或角色"} />
    <small>{filtered.length} 个{noun}</small>
    <button class="lm-primary" type="button" disabled={!mods.length || locked} onclick={() => start()} bind:this={primary}>新建{noun}</button>
  </div>
  <div class="mg-scroll">
    {#each filtered as group (group.id)}
      {@const active = expanded === group.id}
      {@const enabled = group.mod_ids.filter((id) => byId.get(id)?.enabled).length}
      <div class="mg-row group">
        <button type="button" class="expand" aria-expanded={active} onclick={() => expanded = active ? null : group.id}>
          <IconChevronDown size={16} />
          <span class="mg-name"><strong>{group.name}</strong>
            <small>{outfits ? (names.get(group.character) ?? group.character) + " · " : ""}{group.mod_ids.length} 个 Mod · {enabled} 已启用</small></span>
        </button>
        <button class="lm-icon" type="button" aria-label={"编辑 " + group.name} title={"编辑" + noun} disabled={locked}
          onclick={() => start(group)}><IconPencil size={15}/></button>
        <button class="lm-icon" type="button" aria-label={"解散 " + group.name} title={"解散" + noun} disabled={locked}
          onclick={() => { deleting = group; message = error = ""; }}><IconTrash size={15}/></button>
      </div>
      {#if active}
        {#each group.mod_ids as id (id)}
          {@const m = byId.get(id)}
          {#if m}
            <button class="mg-row member" type="button" onclick={() => onlocate(m)} title={"定位 " + m.name}>
              <span class="mg-cut">{m.name}</span>
              <small class="mg-cut">{names.get(m.character) ?? m.character}</small>
              <small class:lm-enabled={m.enabled}>{m.enabled ? "已启用" : "未启用"}</small>
            </button>
          {/if}
        {:else}<p class="mg-empty">暂无成员，可编辑{noun}添加 Mod</p>{/each}
      {/if}
    {:else}
      <ToolEmpty section={outfits ? "outfits" : "collections"}
        title={(filter ? "没有匹配的" : "还没有") + noun}
        hint={filter ? "试试其他名称或角色" : mods.length ? "新建后可在「筛选」中切换" : "导入 Mod 后即可创建" + noun} />
    {/each}
    {#if suggestions.length}
      <h3>同系列建议</h3>
      {#each suggestions as s}
        <div class="mg-row group">
          <IconLayers size={16}/><span class="mg-cut">{s.title}</span><small>{s.ids.length} 个版本</small>
          <button type="button" class="lm-outline" disabled={locked} onclick={() => start(null, s.ids, s.title)}>核对成员</button>
        </div>
      {/each}
    {/if}
  </div>
{/if}
{#if error}<p role="alert">{error}</p>{:else if message}<p class="mg-status" role="status">{message}</p>{/if}

<style>
  .group, .expand { display: flex; align-items: center; gap: 8px; }
  .expand, .group > .mg-cut { flex: 1; min-width: 0; }
  .group .expand { justify-content: flex-start; text-align: left; }
  .expand[aria-expanded=false] :global(svg) { transform: rotate(-90deg); }
  .group .lm-icon { color: var(--lm-sub); }
  .member { width: 100%; display: grid; grid-template-columns: 1fr minmax(90px,20%) 58px; text-align: left; gap: 12px; background: var(--lm-canvas); }
  .member span { padding-left: 24px; }
  .member small:last-child { text-align: right; }
  .mg-scroll h3 { margin: 18px 0 6px 8px; font-size: 14px; }
</style>
