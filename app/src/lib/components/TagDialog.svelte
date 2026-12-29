<script lang="ts">
  import { onMount, tick } from "svelte";
  import type { ModTag, TagEdit } from "$lib/api";
  import type { TagDialogRequest, TagStore } from "$lib/tagStore.svelte";
  import { tagCounts, tagNameError } from "$lib/tags";
  import { toast } from "$lib/toast.svelte";
  import { IconClose, IconPencil, IconSearch, IconTag, IconTrash } from "./icons";

  let { store, request }: { store: TagStore; request: TagDialogRequest } = $props();

  let dialog: HTMLDialogElement;
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLDivElement>();
  let query = $state("");
  let error = $state("");
  let rename = $state.raw<ModTag | null>(null);
  let deleting = $state.raw<ModTag | null>(null);
  let create = $state<string[]>([]);
  let add = $state<number[]>([]);
  let remove = $state<number[]>([]);

  const managing = $derived(request.mode === "manage");
  const targets = $derived(request.mode === "edit" ? request.targets : []);
  const counts = $derived(tagCounts(targets, store.byMod).counts);
  const title = $derived(deleting ? "删除标签" : rename ? "重命名标签" : managing ? "管理标签"
    : targets.length > 1 ? "批量编辑标签" : "编辑标签");
  const name = $derived(query.trim());
  const needle = $derived(name.toLowerCase());
  const visible = $derived(store.tags.filter((tag) => tag.name.toLowerCase().includes(needle)));
  const pending = $derived(create.filter((n) => n.toLowerCase().includes(needle)));
  const exact = $derived(visible.find((tag) => tag.name.toLowerCase() === needle));
  const validation = $derived(tagNameError(name, [
    ...store.tags.filter((tag) => tag.id !== rename?.id).map((tag) => tag.name), ...create,
  ]));
  const rowCount = $derived(store.tags.length + create.length);
  const dirty = $derived(!!(add.length || remove.length || create.length));
  const locked = $derived(store.saving || !store.ready);

  onMount(() => {
    const previous = document.activeElement;
    dialog.showModal();
    input?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
      // 保存后目标可能已不再匹配筛选，详情与原按钮会在本轮更新中一起卸载。
      void tick().then(() => {
        if (document.activeElement !== document.body || document.querySelector("dialog[open]")) return;
        document.querySelector<HTMLElement>(".lm-mod-filters .lm-filter-trigger")?.focus({ preventScroll: true });
      });
    };
  });

  function close() {
    if (!store.saving && store.dialog === request) store.dialog = null;
  }

  function resetChanges() {
    create = [];
    add = [];
    remove = [];
    error = "";
  }

  async function resetField(value = "") {
    query = value;
    error = "";
    await tick();
    if (list) list.scrollTop = 0;
    input?.focus({ preventScroll: true });
    input?.select();
  }

  function back() {
    rename = deleting = null;
    void resetField();
  }

  function toggle(id: number) {
    if (locked) return;
    const count = counts.get(id) ?? 0;
    const added = add.includes(id);
    const removed = remove.includes(id);
    add = add.filter((n) => n !== id);
    remove = remove.filter((n) => n !== id);
    // 部分选中 → 全选 → 全部移除 → 原样，避免误覆盖各自的标签。
    if (added && count) remove.push(id);
    else if (!added && !removed) {
      if (count === targets.length) remove.push(id);
      else add.push(id);
    }
    error = "";
  }

  async function save(edit: TagEdit) {
    error = "";
    try {
      if (!await store.save(edit)) return;
      if (edit.kind === "assign") {
        close();
        toast(edit.mods.length > 1 ? "已更新 " + edit.mods.length + " 个 Mod 的标签" : "已更新标签");
      } else {
        back();
      }
    } catch (err) {
      error = String(err);
    }
  }

  function submitName() {
    if (locked) return;
    if (managing && !rename && exact) return;
    if (exact && !managing) {
      if (!add.includes(exact.id) && (remove.includes(exact.id) || counts.get(exact.id) !== targets.length)) {
        remove = remove.filter((id) => id !== exact?.id);
        if (counts.get(exact.id) !== targets.length) add.push(exact.id);
      }
    } else if (validation) {
      error = validation;
      return;
    } else if (rename) {
      void save({ kind: "rename", id: rename.id, before: rename.name, name });
      return;
    } else if (managing) {
      void save({ kind: "create", name });
      return;
    } else {
      create.unshift(name);
    }
    void resetField();
  }

  function confirmDelete() {
    if (deleting) void save({ kind: "delete", id: deleting.id, before: deleting.name, mod_ids: deleting.mod_ids });
  }
</script>

<dialog
  class="lm-dialog tag-dialog" bind:this={dialog} aria-label={title}
  oncancel={(event) => {
    event.preventDefault();
    if (store.saving) return;
    if (rename || deleting) back();
    else close();
  }}
>
  <header>
    <h2>{title}</h2>
    <button type="button" class="lm-icon" aria-label="关闭" disabled={store.saving} onclick={close}>
      <IconClose />
    </button>
  </header>
  {#if deleting}
    <p class="confirm">删除「<b>{deleting.name}</b>」并解除与 {deleting.mod_ids.length} 个 Mod 的关联？</p>
    <p class="hint">Mod 文件、所属分类和其他标签都会保留。</p>
  {:else}
    {#if request.mode === "edit"}
      <p class="description" title={targets.map((target) => target.name).join("、")}>
        {targets.length === 1 ? targets[0].name : "已选中 " + targets.length + " 个 Mod"}
        {#if request.hidden}<span class="lm-warnText">含 {request.hidden} 项隐藏</span>{/if}
      </p>
    {:else if rename}
      <p class="description">同时更新关联的 {rename.mod_ids.length} 个 Mod</p>
    {/if}
    <form onsubmit={(event) => { event.preventDefault(); submitName(); }}>
      <div class="field">
        {#if !rename}<IconSearch size={15} />{/if}
        <input
          class="lm-field" class:search={!rename} bind:this={input} bind:value={query}
          aria-label={rename ? "新标签名" : "搜索或新建标签"} autocomplete="off" disabled={store.saving}
          placeholder={rename ? "输入标签名" : "搜索或新建标签"} oninput={() => { error = ""; }}
        />
      </div>
      {#if !rename}
        <button type="submit" class="lm-outline" class:assign={!managing}
          disabled={locked || !name || (!!validation && (!exact || managing))}>
          {exact && !managing ? "选中" : managing ? "新建" : "新建并选中"}
        </button>
      {/if}
    </form>
    {#if !rename}
      <div class="caption" class:managing>
        <span>{managing ? "全部标签" : "可用标签"} · {rowCount}</span>
        <span>{managing ? "关联 Mod" : targets.length > 1 ? "未改动的标签保持原样" : "可多选"}</span>
      </div>
      <div class="tag-list" bind:this={list} style:--rows={rowCount}>
        {#each pending as item (item)}
          <label class="tag-row">
            <input type="checkbox" aria-label={item} checked disabled={locked}
              onchange={() => { create = create.filter((n) => n !== item); }} />
            <span class="name">{item}</span><small class="lm-enabled">待新建</small>
          </label>
        {/each}
        {#each visible as tag (tag.id)}
          {#if managing}
            <div class="tag-row">
              <IconTag size={15} />
              <span class="name" title={tag.name}>{tag.name}</span>
              <small>{tag.mod_ids.length} 个</small>
              <button class="lm-icon" type="button" title="重命名" aria-label={"重命名标签 " + tag.name}
                disabled={locked} onclick={() => { rename = tag; void resetField(tag.name); }}>
                <IconPencil size={15} />
              </button>
              <button class="lm-icon trash" type="button" title="删除" aria-label={"删除标签 " + tag.name}
                disabled={locked} onclick={() => { deleting = tag; error = ""; void tick().then(() => dialog.querySelector<HTMLButtonElement>("footer button")?.focus()); }}>
                <IconTrash size={15} />
              </button>
            </div>
          {:else}
            {@const count = counts.get(tag.id) ?? 0}
            {@const active = add.includes(tag.id) || (!remove.includes(tag.id) && count === targets.length)}
            {@const mixed = !active && !remove.includes(tag.id) && count > 0}
            <label class="tag-row">
              <input type="checkbox" checked={active} indeterminate={mixed} aria-label={tag.name}
                disabled={locked} onchange={() => toggle(tag.id)} />
              <span class="name" title={tag.name}>{tag.name}</span>
              {#if add.includes(tag.id)}<small class="lm-enabled">将添加</small>
              {:else if remove.includes(tag.id)}<small class="lm-danger">将移除</small>
              {:else if mixed}<small>{count} / {targets.length} 项</small>
              {:else if targets.length > 1 && active}<small>全部已选</small>{/if}
            </label>
          {/if}
        {/each}
        {#if !visible.length && !pending.length}
          <p class="empty">{store.loading ? "正在读取标签…" : store.error ? "标签暂不可用" :
            name ? "没有匹配的标签" : "还没有标签，在上方输入名称即可新建"}</p>
        {/if}
      </div>
    {/if}
  {/if}

  {#if store.error}
    <div role="alert">{store.error}<button class="lm-plain" type="button" disabled={store.loading} onclick={() => store.reload()}>重试</button></div>
  {:else if error || (name && validation && (rename || !exact) && !deleting)}
    <p role="alert">{error || validation}</p>
  {/if}
  <footer>
    {#if deleting || rename}
      <button type="button" class="lm-outline" disabled={store.saving} onclick={back}>取消</button>
      {#if deleting}
        <button type="button" class="lm-solid" disabled={locked} onclick={confirmDelete}>确认删除</button>
      {:else}
        <button type="button" class="lm-primary" disabled={locked || !!validation || rename?.name === name} onclick={submitName}>保存</button>
      {/if}
    {:else if managing}
      <button type="button" class="lm-primary" disabled={store.saving} onclick={close}>完成</button>
    {:else}
      <button type="button" class="lm-plain reset" disabled={!dirty || locked} onclick={resetChanges}>还原</button>
      <button type="button" class="lm-outline" disabled={store.saving} onclick={close}>取消</button>
      <button type="button" class="lm-primary" disabled={!dirty || locked}
        onclick={() => save({ kind: "assign", mods: targets, add: [...add], remove: [...remove], create: [...create] })}>
        {store.saving ? "保存中…" : "保存标签"}
      </button>
    {/if}
  </footer>
</dialog>

<style>
  .tag-dialog { width: min(456px, 94vw); max-height: calc(100dvh - 32px); padding: 18px 24px 20px; }
  .tag-dialog[open] { display: flex; flex-direction: column; }
  .tag-dialog header { margin-bottom: 12px; flex: none; }
  .description, .hint, .caption, .empty { font-size: 12px; color: var(--lm-sub); }
  .description { margin: -10px 0 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: none; }
  .description span { margin-left: 8px; }
  .confirm { font-size: 14px; }
  .hint { margin-top: 6px; }
  form, .caption, .tag-dialog .tag-row { display: flex; gap: 8px; align-items: center; }
  .field { flex: 1; min-width: 0; position: relative; color: var(--lm-sub); }
  .field :global(svg) { position: absolute; left: 12px; top: 11px; }
  .field .lm-field { height: 36px; margin: 0; }
  .field .search { padding-left: 34px; }
  form button { height: 36px; }
  form .assign { min-width: 92px; }
  .caption { margin: 18px 0 6px; justify-content: space-between; padding-inline: 8px; }
  .caption.managing { padding-right: 84px; }
  .tag-list {
    /* 保持未搜索时的列表高度，避免输入关键词时对话框和输入框上下跳动。 */
    height: clamp(96px, calc(40px * var(--rows) + 10px), min(330px, 44dvh));
    min-height: 96px; overflow-y: auto; overscroll-behavior: contain;
    border-block: 1px solid var(--lm-line); padding-block: 4px;
  }
  .tag-dialog .tag-row { min-height: 40px; border-radius: var(--lm-r); font-size: 13px; margin: 0; padding: 3px 8px; color: var(--lm-text); }
  label.tag-row { cursor: pointer; }
  .tag-row:hover, .tag-row:focus-within { background: var(--lm-hover); }
  .tag-row input { width: 15px; height: 15px; accent-color: var(--lm-accent); cursor: pointer; }
  .name { min-width: 0; flex: 1; margin-left: 2px; overflow-wrap: anywhere; }
  .tag-row small { font-size: 12px; font-variant-numeric: tabular-nums; }
  .tag-row .lm-icon { width: 30px; height: 30px; color: var(--lm-sub); }
  .trash:hover { color: var(--lm-bad); }
  .empty { padding: 32px 0; text-align: center; }
  [role=alert] { margin-top: 10px; color: var(--lm-bad); font-size: 12px; }
  .tag-dialog footer { margin-top: 18px; }
  .tag-dialog .reset { margin-right: auto; padding: 0 8px; min-width: 0; }
</style>
