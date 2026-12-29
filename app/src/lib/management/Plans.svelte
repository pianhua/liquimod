<script lang="ts">
  import ToolEmpty from "./ToolEmpty.svelte";
  import { supportsRuntime } from "$lib/games";
  import { onMount, tick } from "svelte";
  import { api, isTauri, type LibraryIdentity, type ModIndexDto, type Plan } from "$lib/api";
  import { IconPencil, IconTrash, IconUpload } from "$lib/components/icons";
  import FilterSearch from "$lib/components/FilterSearch.svelte";
  import { asRef, type ManagementStore } from "./store.svelte";
  import { downloadPlan, maxPlanSize, parsePlan, resolvePlan, type Resolved } from "./plans";
  import ModPicker from "./ModPicker.svelte";
  import PlanImport from "./PlanImport.svelte";

  let { store, scope, mods, names, gameRunning, onchanged }: {
    store: ManagementStore; scope: LibraryIdentity; mods: ModIndexDto[];
    names: ReadonlyMap<string,string>; gameRunning: boolean; onchanged: () => Promise<void>;
  } = $props();

  let plans = $state.raw<Plan[]>([]);
  let mode = $state<"list" | "edit" | "import" | "delete" | "preview">("list");
  let target = $state.raw<Plan | null>(null);
  let query = $state("");
  let loading = $state(true);
  let error = $state("");
  let status = $state("");
  let name = $state("");
  let note = $state("");
  let backup = $state(true);
  let keep = $state(true);
  let selected = $state.raw<number[]>([]);
  let imported = $state.raw<Resolved[]>([]);
  let mapping = $state<PlanImport>();
  let upload = $state<HTMLInputElement>();
  let input = $state<HTMLInputElement>();
  let dismiss = $state<HTMLButtonElement>();
  let add = $state<HTMLButtonElement>();
  const resourceOnly = $derived(!supportsRuntime(scope.game));
  const enabled = $derived(mods.filter((m) => m.enabled));
  const index = $derived(new Map(mods.map((m) => [m.id, m])));
  const filtered = $derived(plans.filter((p) => (p.name + " " + p.note).toLowerCase().includes(query.trim().toLowerCase())));
  const missing = $derived(target?.mod_ids.filter((id) => !index.has(id)) ?? []);
  const wanted = $derived(new Set(target?.mod_ids ?? []));
  const changes = $derived(mods.filter((m) => m.enabled !== wanted.has(m.id)));
  const enabling = $derived(changes.filter((m) => !m.enabled).length);
  const duplicate = $derived(plans.some((p) => p.id !== target?.id && p.name.toLowerCase() === name.trim().toLowerCase()));
  const locked = $derived(loading || store.busy);

  onMount(() => { void reload(); });
  async function reload() {
    loading = true;
    try { plans = await api.listPlans(scope); }
    catch (e) { error = String(e); }
    finally { loading = false; }
  }

  function reset(row: Plan | null = null) {
    error = status = "";
    target = row;
    backup = keep = true;
  }
  export function cancel() {
    if (mode === "list") return false;
    if (mapping?.back()) return true;
    mode = "list";
    target = null;
    error = "";
    void tick().then(() => add?.focus());
    return true;
  }

  function edit(ids: number[]) {
    selected = ids.filter((id) => index.has(id));
    mode = "edit";
    void tick().then(() => input?.focus());
  }

  function start(row: Plan | null) {
    reset(row);
    name = row?.name ?? "";
    note = row?.note ?? "";
    edit(row?.mod_ids ?? enabled.map((m) => m.id));
  }

  async function save() {
    if (locked || !name.trim() || duplicate) return;
    store.busy = true;
    error = "";
    try {
      const members = selected.map((id) => {
        const row = index.get(id);
        if (!row) throw new Error("索引已改变，请重新选择");
        return asRef(row);
      });
      plans = await api.savePlan(scope, { original: target, name: name.trim(), note: note.trim(), members, keep_missing: keep ? missing : [] });
      query = "";
      status = "已保存「" + name.trim() + "」" + (resourceOnly ? "" : "，启用状态未变");
      cancel();
    } catch (e) { error = String(e); }
    finally { if (store.scope === scope) store.busy = false; }
  }

  function confirmRemoval(p: Plan) {
    reset(p);
    mode = "delete";
    void tick().then(() => dismiss?.focus());
  }

  async function remove() {
    if (!target || locked) return;
    store.busy = true;
    error = "";
    const row = target;
    try {
      await api.deletePreset(row.id, scope, row);
      plans = plans.filter((p) => p.id !== row.id);
      status = "已删除预设「" + row.name + "」";
      cancel();
    } catch (e) { error = String(e); }
    finally { if (store.scope === scope) store.busy = false; }
  }

  async function exportFile(p: Plan) {
    reset();
    store.busy = true;
    try {
      if (isTauri()) {
        if (!await api.exportPlan(scope, p)) return;
      } else downloadPlan(p, mods, scope.game);
      status = "已导出「" + p.name + "」的清单与备注";
    } catch (e) { error = String(e); }
    finally { if (store.scope === scope) store.busy = false; }
  }

  async function readFile() {
    const file = upload?.files?.[0];
    if (!file || !upload) return;
    upload.value = "";
    reset();
    store.busy = true;
    try {
      if (file.size > maxPlanSize) throw new Error("文件超过 4 MB");
      const doc = parsePlan(await file.text(), scope.game);
      name = doc.name;
      note = doc.note;
      imported = resolvePlan(doc.mods, mods);
      mode = "import";
    } catch (e) { error = String(e); }
    finally { if (store.scope === scope) store.busy = false; }
  }

  async function apply() {
    if (gameRunning || locked || !changes.length || mode !== "preview") return;
    store.busy = true;
    status = error = "";
    try {
      const backupName = "停用前 " + new Date().toLocaleString("sv-SE", { hour12: false });
      const result = await api.applyPlan(scope, target
        ? { kind: "apply", plan: target, members: mods.filter((m) => wanted.has(m.id)).map(asRef) }
        : { kind: "disable_all", backup: backup ? backupName : null }, enabled.map(asRef));
      status = "已启用 " + result.enabled + " 项，停用 " + result.disabled + " 项" +
        (!target && backup ? " · 已保存「" + backupName + "」" : "");
      cancel();
    } catch (e) {
      cancel();
      error = String(e);
    } finally {
      // 部分部署失败也需要重新展示实际状态和此前保存的快照。
      if (store.scope === scope) {
        await Promise.all([onchanged(), reload()]);
        store.busy = false;
      }
    }
  }
</script>

{#if mode === "list"}
  <div class="mg-toolbar">
    <FilterSearch label="搜索预设和备注" bind:value={query} />
    <input type="file" hidden accept="application/json,.json" aria-label="选择预设文件" bind:this={upload} onchange={readFile} />
    <button type="button" class="lm-outline" disabled={locked} onclick={() => upload?.click()}><IconUpload size={15}/>导入清单</button>
    <button type="button" class="lm-primary" disabled={locked} onclick={() => start(null)} bind:this={add}>新建预设</button>
  </div>
  <div class="mg-scroll">
    {#each filtered as p (p.id)}
      <div class="mg-row plan">
        <div class="mg-name">
          <strong title={p.name}>{p.name}</strong>
          <small title={p.note}>{p.mod_ids.length} 个 Mod{p.note ? " · " + p.note : ""}</small>
        </div>
        <div class="mg-actions">
          <button type="button" class="lm-icon" aria-label={"编辑预设 " + p.name} title="编辑成员和备注" disabled={locked} onclick={() => start(p)}><IconPencil size={15}/></button>
          <button type="button" class="lm-plain" aria-label={"导出预设 " + p.name} title="导出 JSON，包含预设备注" disabled={locked} onclick={() => exportFile(p)}>导出</button>
          <button type="button" class="lm-icon" aria-label={"删除预设 " + p.name} title="删除预设" disabled={locked} onclick={() => confirmRemoval(p)}><IconTrash size={15}/></button>
          {#if !resourceOnly}
            <button type="button" class="lm-outline" aria-label={"预览预设 " + p.name} disabled={locked} onclick={() => { reset(p); mode = "preview"; }}>预览</button>
          {/if}
        </div>
      </div>
    {:else}
      {#if loading}<p class="mg-empty" role="status">正在读取预设…</p>
      {:else}<ToolEmpty section="plans" title={query ? "没有匹配的预设" : "暂无预设"}
        hint={query ? undefined : "新建预设或导入已有的 JSON 清单"} />{/if}
    {/each}
  </div>
  <div class="mg-foot">
    {#if resourceOnly}<small>当前游戏支持保存和交换清单，暂未开放应用预设。</small>
    {:else}
    <small>当前仓库共 {enabled.length} 个 Mod 已启用</small>
    <button class="lm-outline" type="button" disabled={locked || !enabled.length} onclick={() => { reset(); mode = "preview"; }}>全部停用…</button>
    {/if}
  </div>
{:else if mode === "delete"}
  <div class="mg-scroll">
    <div class="mg-row mg-name">
      <strong class="mg-cut">删除预设「{target?.name}」？</strong>
      <small>仅删除这份清单和备注，保留所有 Mod。此操作无法撤销。</small>
    </div>
  </div>
  <div class="mg-foot">
    <button class="lm-outline" type="button" disabled={locked} bind:this={dismiss} onclick={cancel}>取消</button>
    <button class="lm-primary lm-danger" type="button" disabled={locked} onclick={remove}>确认删除预设</button>
  </div>
{:else if mode === "edit"}
  <div class="mg-toolbar">
    <input type="text" class="lm-field" aria-label="预设名称" placeholder="预设名称" maxlength="80" bind:this={input} bind:value={name} disabled={locked}/>
    <input type="text" class="lm-field" aria-label="预设备注" placeholder="备注（可选）" maxlength="500" bind:value={note} disabled={locked}/>
  </div>
  <ModPicker {mods} {names} bind:selected disabled={locked}/>
  {#if missing.length}
    <label class="retain"><input type="checkbox" bind:checked={keep}/>保留 {missing.length} 个缺失项的引用，以便回收站恢复后继续使用</label>
  {/if}
  <div class="mg-foot">
    <small class:lm-danger={duplicate}>{duplicate ? "已有同名预设，请更换名称" : resourceOnly ? "清单只记录选中的 Mod" : selected.length ? "保存不会改变当前启用状态" : "空预设应用后将停用全部 Mod"}</small>
    <button class="lm-outline" type="button" disabled={locked} onclick={cancel}>取消</button>
    <button class="lm-primary" type="button" disabled={locked || duplicate || !name.trim()} onclick={save}>保存预设</button>
  </div>
{:else if mode === "import"}
  <PlanImport rows={imported} {names} {mods} onnext={edit} oncancel={cancel} bind:this={mapping}/>
{:else}
  <div class="mg-toolbar">
    <strong class="mg-cut">{target?.name ?? "全部停用"}</strong>
    <small>将启用 {enabling} 项 · 停用 {changes.length - enabling} 项 · 缺失 {missing.length} 项</small>
  </div>
  <div class="mg-scroll">
    {#each changes as m (m.id)}
      <div class="mg-row plan">
        <span class="mg-cut">{m.name}</span>
        <small class="mg-cut">{names.get(m.character) ?? m.character}</small>
        <small class:lm-enabled={!m.enabled}>{m.enabled ? "停用" : "启用"}</small>
      </div>
    {:else}<p class="mg-empty">已与当前启用状态一致</p>{/each}
  </div>
  {#if !target}
    <label class="retain"><input type="checkbox" bind:checked={backup} disabled={locked}/>将当前启用清单另存为预设，以便恢复</label>
  {/if}
  <div class="mg-foot">
    <small>{gameRunning ? "退出游戏后才能应用" : "影响当前游戏的整个仓库"}</small>
    <button type="button" class="lm-outline" disabled={locked} onclick={cancel}>返回</button>
    <button type="button" class="lm-primary" disabled={locked || gameRunning || !changes.length} onclick={apply}>
      {target ? "确认应用" : "确认全部停用"}
    </button>
  </div>
{/if}
{#if error}<p role="alert">{error}</p>{:else if status}<p class="mg-status" role="status">{status}</p>{/if}

<style>
  .plan { display: flex; gap: 18px; align-items: center; }
  .plan > :first-child { flex: 1; }
  .plan > small:nth-child(2) { width: 25%; }
  .mg-toolbar > strong { margin-right: auto; }
  :global(.lm-management) label.retain { display: flex; align-items: center; gap: 8px; margin: 0; }
</style>
