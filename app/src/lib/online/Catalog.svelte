<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { OnlineStore } from "./store.svelte";
  import TransferRow from "./TransferRow.svelte";
  import { IconLink } from "$lib/components/icons";

  let { online, blocked, onpreview }: {
    online: OnlineStore;
    blocked: boolean;
    onpreview: (paths: string[]) => void;
  } = $props();

  let onlyJobs = $state(false);
  const queue = $derived(online.resources);
  const catalog = $derived(online.catalog);
  const terms = $derived(online.query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean));
  const matches = $derived.by(() => {
    const entries = catalog?.items ?? [];
    if (onlyJobs) {
      const index = new Map(entries.map((item) => [item.file.id, item]));
      return queue.jobs.flatMap((j) => index.get(j.file.id) ?? []);
    }
    return entries.filter(({ title, author, description, file }) => {
      const text = [title, author, description, file.name, file.host].join(" ").toLocaleLowerCase();
      return terms.every((s) => text.includes(s));
    });
  });
  const done = $derived(queue.jobs.filter((j) => j.phase === "ready").length);
  let rechecking = $state(false);
  let closed = false;
  onDestroy(() => { closed = true; });

  async function previewReady() {
    if (blocked || rechecking || online.reading) return;
    const ready = queue.jobs.filter((job) => job.phase === "ready");
    rechecking = true;
    try {
      const paths: string[] = [];
      for (const job of ready) {
        if (closed || blocked) return;
        const path = await queue.verify(job, false);
        if (!path) return;
        paths.push(path);
      }
      if (!closed && !blocked && paths.length) onpreview(paths);
    } finally { rechecking = false; }
  }

  const locked = $derived(online.reading || rechecking || queue.busy);
  const changed = $derived(!!catalog && online.loadedAddress !== online.address.trim());
  let address: HTMLInputElement;
  let search = $state<HTMLInputElement>();

  function revert() {
    if (locked) return;
    online.address = online.loadedAddress;
    online.catalogError = "";
    address.focus();
    address.select();
  }

  function cancelEdit(event: KeyboardEvent) {
    if (event.key === "Escape" && changed && !locked && !event.isComposing) {
      event.preventDefault();
      revert();
    }
  }
  async function load(event: SubmitEvent) {
    event.preventDefault();
    if (locked || !online.address.trim()) return;
    await online.load();
    if (closed) return;
    if (!online.catalogError) onlyJobs = false;
    await tick();
    if (closed || (document.activeElement !== document.body && document.activeElement !== address)) return;
    if (online.catalogError) address.focus();
    else search?.focus();
  }
</script>

<form class="mg-toolbar location" onsubmit={load}>
  <input class="lm-field" type="text" inputmode="url" bind:value={online.address} bind:this={address}
    autocomplete="off" spellcheck="false" maxlength="4096" readonly={locked}
    onkeydown={cancelEdit} oninput={() => online.catalogError = ""}
    title={locked ? "请等待当前任务完成后再切换目录" : undefined}
    aria-label="HTTPS 目录地址" placeholder="https://example.org/catalog.json" />
  <button type="submit" class="lm-primary" disabled={locked || !online.address.trim()}>
    {online.reading ? "读取中…" : catalog && online.loadedAddress === online.address.trim() ? "刷新目录" : "读取目录"}
  </button>
</form>

{#if online.catalogError}<p role="alert">{online.catalogError}</p>{/if}
{#if catalog && changed}
  <div class="mg-scroll start previous">
    <h3><IconLink size={18}/>{online.reading ? "正在读取新目录…" : "地址已更改"}</h3>
    <p>上次读取的目录仍保留在本次会话中。新目录读取成功后会替换列表，已下载的文件会保留。</p>
    <div class="mg-toolbar">
      <small class="mg-cut" title={catalog.title}>{catalog.host} · {catalog.title}</small>
      <button type="button" class="lm-outline" disabled={locked} onclick={revert}>返回原目录</button>
    </div>
  </div>
{:else if catalog}
  <div class="mg-toolbar heading">
    <div role="group" aria-label="资源视图" class="modes">
      <button type="button" aria-pressed={!onlyJobs} onclick={() => onlyJobs = false}>目录 {catalog.items.length}</button>
      <button type="button" aria-pressed={onlyJobs} onclick={() => onlyJobs = true}>下载队列 {queue.jobs.length}</button>
    </div>
    {#if !onlyJobs}
      <input class="lm-field" type="search" bind:this={search} bind:value={online.query} aria-label="搜索资源" placeholder="搜索标题、作者或文件名" />
    {:else}
      <small role="status">进行中 {queue.count} · 已校验 {done}</small>
    {/if}
  </div>
  <div class="mg-scroll" aria-label="资源列表" role="region">
    {#key onlyJobs}
      {#each matches as item (item.file.id)}
        <TransferRow file={item.file} title={item.title} description={item.description} author={item.author}
          {queue} disabled={online.reading || rechecking} preview={(path) => onpreview([path])} {blocked} />
      {:else}
        <p class="mg-empty">{onlyJobs ? "还没有下载任务" : terms.length ? "没有匹配的资源" : "这个目录暂时没有资源"}</p>
      {/each}
    {/key}
  </div>
  <div class="mg-foot footer">
    <small class="mg-cut" title={catalog.title + " · " + catalog.host}>{catalog.title} · {catalog.host}</small>
    {#if onlyJobs && (done > 1 || rechecking) && !blocked}
      <button type="button" class="lm-outline" disabled={rechecking || online.reading || queue.jobs.some((j) => j.phase === "checking")} onclick={previewReady}>
        {rechecking ? "正在复核…" : "批量预览 " + done + " 项"}
      </button>
    {:else}
      <small class:mg-warn={blocked}>{blocked ? "退出游戏后可导入" : "点击文件名可查看校验值"}</small>
    {/if}
  </div>
{:else}
  <div class="mg-scroll start">
    <h3><IconLink size={18}/>添加资源目录</h3>
    <p>粘贴与当前游戏匹配的 LiquiMod 目录地址。地址只在本次会话中保留，切换游戏会清空队列。</p>
    <ol>
      <li>核对资源名称、作者与实际下载域名。</li>
      <li>按需下载 ZIP、7z 或 RAR，单个文件不超过 2 GB。</li>
      <li>校验通过后，进入批量导入预览并确认角色。</li>
    </ol>
    <details>
      <summary>目录格式要求</summary>
      <p>使用 UTF-8 JSON 文件，格式为 liquimod.catalog，版本为 1。目录包含 game、title、items，最多 500 项，文件不超过 1 MB。</p>
      <p>每项提供 title、filename、url、bytes、sha256，可选 author 与 description。请勿在地址中包含账户凭据。</p>
    </details>
  </div>
{/if}

<style>
  .location button { min-width: 88px; }
  .location input:read-only { color: var(--lm-sub); }
  .previous .mg-toolbar { margin-top: 18px; justify-content: space-between; }
  .previous button { flex-shrink: 0; }
  .modes {
    display: flex; gap: 2px; padding: 3px; background: var(--lm-canvas);
    border: 1px solid var(--lm-line); border-radius: var(--lm-r);
  }
  .modes button { height: 26px; padding: 0 12px; color: var(--lm-sub); border-radius: 5px; }
  .modes button[aria-pressed=true] { color: var(--lm-accent); background: var(--lm-selected); font-weight: 600; }
  .modes button:hover { color: var(--lm-ink); }
  .heading small { margin-left: auto; }
  .footer small { font-size: 12px; }
  .footer small + small { white-space: nowrap; flex-shrink: 0; }
  .start { padding: 26px 4px; color: var(--lm-sub); line-height: 22px; }
  .start h3 { display: flex; align-items: center; gap: 8px; color: var(--lm-ink); font-size: 15px; }
  .start p { margin-top: 8px; }
  ol { padding-left: 20px; margin: 18px 0 22px; list-style: decimal; }
  li { padding-left: 4px; margin-top: 6px; }
  li::marker { color: var(--lm-sub); font-variant-numeric: tabular-nums; }
  summary { cursor: pointer; color: var(--lm-accent); width: fit-content; }
</style>
