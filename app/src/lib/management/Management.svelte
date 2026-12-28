<script lang="ts">
  import { supportsRuntime } from "$lib/games";
  import { onMount, tick } from "svelte";
  import { api, type LibraryIdentity, type ModIndexDto } from "$lib/api";
  import { IconClose, IconTrash, IconLayers, IconGrid, IconBroom, IconBookmark, IconKeyboard, IconLink } from "$lib/components/icons";
  import { tools, type ManagementStore, type Section } from "./store.svelte";
  import Catalog from "$lib/online/Catalog.svelte";
  import Keys from "./Keys.svelte";
  import Recycle from "./Recycle.svelte";
  import Tidy from "./Tidy.svelte";
  import Plans from "./Plans.svelte";
  import Groups from "./Groups.svelte";
  import "./tools.css";

  let { store, scope, gameName, gameRunning, names, onchanged, onlocate, onpreview }: {
    store: ManagementStore; scope: LibraryIdentity; gameName: string; gameRunning: boolean;
    names: ReadonlyMap<string, string>; onchanged: () => Promise<void>;
    onpreview: (paths: string[]) => void;
    onlocate: (m: ModIndexDto) => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let groups = $state<Groups>();
  let recycle = $state<Recycle>();
  let tidy = $state<Tidy>();
  let plans = $state<Plans>();
  let keys = $state<Keys>();
  let mods = $state.raw<ModIndexDto[]>([]);
  let error = $state("");
  let loading = $state(true);
  let serial = 0;
  const current = $derived(tools.find((t) => t.id === store.section) ?? tools[0]);

  async function load(background = false) {
    const seq = ++serial;
    if (!background) loading = true;
    error = "";
    try {
      const rows = await api.listModIndex();
      if (seq === serial) mods = rows ?? [];
    } catch (e) {
      if (seq === serial) error = String(e);
    } finally {
      if (seq === serial) loading = false;
    }
  }

  async function changed() {
    await Promise.all([load(true), onchanged()]);
  }

  function close() {
    if (!store.busy) store.section = null;
  }

  function cancel(e: Event) {
    e.preventDefault();
    if (store.busy || recycle?.cancel() || groups?.cancel() || tidy?.cancel() || plans?.cancel() || keys?.cancel()) return;
    close();
  }

  function switchTo(id: Section) {
    if (id !== store.section) store.open(id);
  }

  onMount(() => {
    const previous = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("nav [aria-current]")?.focus();
    void load();
    return () => {
      serial++;
      dialog.close();
      void tick().then(() => {
        if (previous instanceof HTMLElement && previous.isConnected && !document.querySelector("dialog[open]")) previous.focus({ preventScroll: true });
      });
    };
  });
</script>

<dialog class="lm-dialog lm-management" aria-label="仓库管理" bind:this={dialog} oncancel={cancel}>
  <nav aria-label="仓库管理工具">
    <h2>仓库管理</h2>
    {#each tools as tool}
      <button type="button" class="lm-plain" aria-current={tool.id === store.section ? "page" : undefined}
        disabled={store.busy} onclick={() => switchTo(tool.id)}>
        {#if tool.id === "bin"}<IconTrash size={16} />
        {:else if tool.id === "online"}<IconLink size={16}/>
        {:else if tool.id === "outfits"}<IconGrid size={16}/>
        {:else if tool.id === "tidy"}<IconBroom size={16}/>
        {:else if tool.id === "keys"}<IconKeyboard size={16}/>
        {:else if tool.id === "plans"}<IconBookmark size={16}/>
        {:else}<IconLayers size={16}/>{/if}
        {tool.label}
      </button>
    {/each}
    <small class="mg-cut">{gameName}</small>
  </nav>
  <section class="mg-body" aria-label={current.label}>
    <header>
      <h2>{current.label}</h2>
      <button type="button" class="lm-icon" title="关闭" aria-label="关闭仓库管理" disabled={store.busy} onclick={close}><IconClose /></button>
    </header>
    <p class="mg-hint">{current.id === "plans" && !supportsRuntime(scope.game) ? "为这个仓库编辑成员和备注，可导入或导出 JSON 清单。" : current.hint}</p>
    {#key current.id}
      {#if current.id === "bin"}
        <Recycle {store} {scope} {gameRunning} {names} onchanged={changed} bind:this={recycle}/>
      {:else if current.id === "online"}
        <Catalog online={store.online} blocked={gameRunning} {onpreview}/>
      {:else if current.id === "keys"}
        <Keys {store} {scope} {names} bind:this={keys}/>
      {:else if current.id === "tidy"}
        <Tidy {store} {scope} {names} {gameRunning} onchanged={changed} bind:this={tidy}/>
      {:else if error}
        <p role="alert">{error} <button type="button" class="lm-plain" onclick={() => load()}>重试</button></p>
      {:else if loading}
        <p class="mg-empty">正在读取 Mod 索引…</p>
      {:else if current.id === "plans"}
        <Plans {store} {scope} {names} {gameRunning} {mods} onchanged={changed} bind:this={plans}/>
      {:else}
        <Groups {store} {scope} {names} {mods} outfits={current.id === "outfits"} {onlocate} bind:this={groups}/>
      {/if}
    {/key}
  </section>
</dialog>
