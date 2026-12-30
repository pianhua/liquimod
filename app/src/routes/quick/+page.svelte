<script lang="ts">
  import { onMount, tick } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { api, isTauri, type QuickIndex, type QuickMod } from "$lib/api";
  import { supportsRuntime } from "$lib/games";
  import { applyTheme, cachedTheme, type ThemePreferences } from "$lib/theme";
  import { IconClose, IconGrip, IconMonitor, IconPackage, IconRefresh, IconSearch, IconStar } from "$lib/components/icons";
  import { quickRows, filtered, views, type Filter } from "$lib/desktop/rows";

  let index = $state.raw<QuickIndex>();
  let query = $state("");
  let view = $state<Filter>("全部");
  let chosen = $state<number>();
  let limit = $state(80);
  let busy = $state(false);
  let error = $state("");
  let loading = $state(true);
  let picture = $state<string | null>(null);
  let search: HTMLInputElement;
  let list: HTMLDivElement;
  let serial = 0;
  let themeRevision = 0;
  const rows = $derived(quickRows(index));
  const visible = $derived(filtered(rows, view, query));
  const selected = $derived(visible.find((r) => r.mod.id === chosen) ?? visible[0]);
  const context = $derived(index && { game: index.game, library_root: index.library_root });
  const runtime = $derived(index && supportsRuntime(index.game));
  const enabled = $derived(rows.filter((r) => r.mod.enabled).length);
  const warning = $derived(index?.warn_multiple && selected?.mod.enabled && selected.count > 1);

  async function load() {
    const current = ++serial;
    const themeAtRequest = themeRevision;
    try {
      const data = await api.quickIndex();
      if (current !== serial) return;
      if (data.game !== index?.game || data.library_root !== index?.library_root) {
        view = "全部";
        query = "";
        reset();
      }
      index = data;
      if (themeAtRequest === themeRevision) applyTheme(data.theme, data.appearance);
      error = "";
    } catch (e) {
      if (current === serial) {
        index = undefined;
        error = String(e);
      }
    } finally {
      if (current === serial) loading = false;
    }
  }
  function reset() {
    chosen = undefined;
    limit = 80;
    if (list) list.scrollTop = 0;
  }
  function close() {
    if (isTauri()) void getCurrentWindow().close();
    else window.close();
  }

  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await action();
    } catch (e) {
      await load();
      error = String(e);
    } finally {
      busy = false;
    }
  }
  function toggle(mod: QuickMod) {
    const scope = context;
    if (!mod.source_available || !scope || !index?.configured) return;
    chosen = mod.id;
    void run(async () => {
      await api.setModEnabled(mod.id, !mod.enabled, { context: scope, entry: mod });
      await load();
      if (view === "已启用" && mod.enabled) search.focus();
    });
  }

  $effect(() => {
    const mod = selected?.mod;
    const scope = context;
    let live = true;
    picture = null;
    if (!scope || !mod?.source_available) return;
    const handle = setTimeout(() => {
      void api.quickPreview(scope, mod)
        .then((url) => { if (live) picture = url; })
        .catch(() => {});
    }, 80);
    return () => { live = false; clearTimeout(handle); };
  });

  async function keyboard(e: KeyboardEvent) {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) { query = ""; reset(); search.focus(); }
      else close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const i = visible.indexOf(selected) + (e.key === "ArrowDown" ? 1 : -1);
      if (!visible[i]) return;
      chosen = visible[i].mod.id;
      limit = Math.max(limit, i + 1);
      await tick();
      list?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
    }
  }

  function syncTheme(prefs: ThemePreferences) {
    themeRevision++;
    applyTheme(prefs.theme, prefs.appearance);
  }

  onMount(() => {
    void load();
    const initialFocus = requestAnimationFrame(() => {
      if (document.activeElement === document.body) search.focus();
    });
    if (!isTauri()) {
      const sync = (event: StorageEvent) => {
        if (event.key !== "liquimod_theme" && event.key !== "liquimod_appearance") return;
        syncTheme(cachedTheme());
      };
      window.addEventListener("storage", sync);
      return () => {
        window.removeEventListener("storage", sync);
        cancelAnimationFrame(initialFocus);
      };
    }
    let cancelled = false;
    let timer: number;
    const cleanup: (() => void)[] = [];
    function subscribe<T>(event: string, handler: (data: T) => void) {
      void listen<T>(event, ({ payload }) => {
        if (cancelled) return;
        handler(payload);
      }).then((off) => { if (cancelled) off(); else cleanup.push(off); })
        .catch((e) => { error = String(e); });
    }
    subscribe("quick-theme-changed", syncTheme);
    for (const event of ["quick-invalidated", "quick-focused", "game-status-changed", "game-switched"]) {
      subscribe(event, () => {
        if (event === "quick-focused") { search.focus(); search.select(); }
        if (event === "game-switched") { index = undefined; serial++; }
        clearTimeout(timer);
        timer = window.setTimeout(load, 60);
      });
    }
    return () => { cancelled = true; serial++; cancelAnimationFrame(initialFocus); clearTimeout(timer); cleanup.forEach((off) => off()); };
  });
</script>

<svelte:head><title>LiquiMod · 置顶小窗</title></svelte:head>
<svelte:window onkeydown={keyboard} />
<main class="lm-app quick">
  <header data-tauri-drag-region="deep">
    <IconGrip />
    <h1 data-tauri-drag-region>LiquiMod</h1>
    <small data-tauri-drag-region>{index?.display_name ?? "置顶小窗"}</small>
    <button type="button" class="lm-icon" aria-label="显示主窗口" title="显示主窗口" onclick={() => run(api.showMain)}><IconMonitor /></button>
    <button type="button" class="lm-icon" aria-label="关闭小窗" title="关闭小窗 · Esc" onclick={close}><IconClose /></button>
  </header>
  <section class="controls" aria-label="小窗筛选">
    <label>
      <IconSearch />
      <input class="lm-field" type="search" aria-label="搜索 Mod、角色或标签" placeholder="搜索 Mod、角色或标签" bind:this={search} bind:value={query} oninput={reset} />
    </label>
    <div>
      <div class="lm-segment" role="group" aria-label="小窗显示范围">
        {#each views.filter((tab) => runtime || tab !== "已启用") as tab}
          <button type="button" aria-pressed={view === tab}
            onclick={() => { view = tab; reset(); }}>{tab}</button>
        {/each}
      </div>
      <small>{visible.length} 项</small>
    </div>
  </section>
  <div class="items" role="list" aria-label="小窗 Mod 列表" bind:this={list}
    onscroll={() => { if (list.scrollHeight - list.scrollTop - list.clientHeight < 120) limit += 60; }}>
    {#each visible.slice(0, limit) as { mod } (mod.id)}
      <div role="listitem" class:active={selected?.mod.id === mod.id}>
        <button type="button" class="pick" aria-current={selected?.mod.id === mod.id}
          onclick={() => chosen = mod.id}>
          <span class="sr-only">预览</span>
          <strong>{#if mod.is_favorite}<IconStar size={13} />{/if}<span>{mod.name}</span></strong>
          <small>{mod.label}{mod.source_available ? "" : " · 来源离线"}</small>
        </button>
        {#if runtime}
          <button type="button" class="lm-sw" role="switch" aria-checked={mod.enabled} aria-label={mod.name}
            disabled={busy || !index?.configured || !mod.source_available} onclick={() => toggle(mod)}></button>
        {/if}
      </div>
    {:else}
      <p>{loading ? "正在读取仓库…" : error ? "暂时无法读取" : rows.length ? "没有匹配项" : "仓库里还没有 Mod"}</p>
    {/each}
    {#if limit < visible.length}
      <button type="button" class="lm-plain" onclick={() => limit += 80}>显示更多</button>
    {/if}
  </div>
  {#if selected}
    <section class="info" aria-label="当前预览">
      <div class="thumb">
        {#if picture}<img src={picture} alt={selected.mod.name} onerror={() => picture = null} />
        {:else}<IconPackage size={24} />{/if}
      </div>
      <div>
        <strong title={selected.mod.name}>{selected.mod.name}</strong>
        <small>{selected.mod.label}{#if runtime} · {selected.mod.enabled ? "已启用" : "已停用"}{/if}</small>
        {#if warning}<small class="lm-warning">同角色已启用 {selected.count} 个 Mod，可能冲突</small>
        {:else if selected.tags.length}<small title={selected.tags.join(" · ")}>{selected.tags.join(" · ")}</small>{/if}
      </div>
    </section>
  {/if}
  {#if error}
    <div class="notice" role="alert">{error}<button type="button" class="lm-plain" onclick={load}>重试</button></div>
  {:else if index && !index.configured}
    <div class="notice">{runtime ? "请在主窗口配置 Mods 目录后启停" : "当前游戏仅管理资源，可在此预览"}</div>
  {/if}
  <footer>
    <small role="status">{#if runtime}已启用 {enabled} / {rows.length}{:else}共 {rows.length} 个 Mod{/if}</small>
    {#if runtime && index?.running && index.configured}
      <button type="button" class="lm-hot" disabled={busy} onclick={() => run(api.triggerRefreshGame)}><IconRefresh />手动热重载 F10</button>
    {:else}
      <small>↑ ↓ 选择　Esc 关闭</small>
    {/if}
  </footer>
</main>

<style>
  .quick { height: 100dvh; display: flex; flex-direction: column; background: var(--lm-canvas); border: 1px solid var(--lm-line); border-radius: 0; }
  header, .controls > div, footer, .info, .items > div { display: flex; align-items: center; }
  header { padding: 8px 8px 2px 12px; gap: 4px; color: var(--lm-sub); }
  header > :global(svg) { pointer-events: none; }
  header h1 { flex: none; font-size: 16px; line-height: 22px; color: var(--lm-ink); }
  header .lm-icon { width: 30px; height: 30px; }
  header small { margin: 0 auto 0 5px; }
  .controls { padding: 6px 16px 8px; }
  label { display: flex; position: relative; align-items: center; }
  label :global(svg) { position: absolute; left: 10px; color: var(--lm-sub); }
  .controls input { width: 100%; padding-left: 34px; font-size: 13px; border-radius: var(--lm-pill); }
  .controls > div { margin-top: 8px; gap: 4px; }
  .controls small { margin-left: auto; }
  .lm-segment { height: 30px; }
  .lm-segment button { padding-inline: 12px; min-width: 60px; }
  .items { overflow-y: auto; flex: 1; padding: 0 8px 4px; }
  .items > div { border-radius: 12px; gap: 12px; padding-right: 8px; }
  .items > div:not(.active):hover { background: var(--lm-hover); }
  .items > div.active { background: var(--lm-selected); }
  .items p { text-align: center; padding-block: 28px; }
  .pick { display: flex; flex: 1; min-width: 0; flex-direction: column; align-items: stretch; text-align: left; padding: 8px; gap: 1px; border-radius: 6px; }
  .pick strong { font-weight: 500; display: flex; align-items: center; gap: 4px; }
  .pick :global(svg) { color: var(--lm-accent); width: 13px; }
  strong, small, .pick span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  small { font-size: 12px; }
  .info { gap: 12px; margin: 4px 8px 0; padding: 8px; background: var(--lm-panel); border-radius: var(--lm-card-radius); box-shadow: var(--lm-card-shadow); }
  .info > div { min-width: 0; line-height: 20px; }
  .thumb { width: 64px; height: 64px; flex: none; background: var(--lm-inset); border-radius: var(--lm-r); display: grid; place-items: center; overflow: hidden; }
  .thumb :global(svg) { width: 24px; height: 24px; color: var(--lm-quiet); }
  .thumb img { width: 100%; height: 100%; object-fit: contain; }
  footer { height: 40px; padding: 0 16px; justify-content: space-between; }
  footer button { height: 28px; }
  .notice { padding: 6px 16px; color: var(--lm-warn); border-top: 1px solid var(--lm-line); font-size: 12px; max-height: 72px; overflow: auto; overflow-wrap: anywhere; }
  @media (height < 480px) {
    .pick { padding-block: 3px; }
    .info { padding-block: 6px; }
    .thumb { width: 48px; height: 48px; }
    .controls { padding-block: 4px 8px; }
    footer { height: 36px; }
  }
</style>
