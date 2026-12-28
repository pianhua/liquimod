<script lang="ts">
  import { onDestroy } from "svelte";
  import { IconChevronRight, IconFolderOpen } from "$lib/components/icons";
  import { fmtSize } from "$lib/modFormat";
  import type { Offer } from "./client";
  import type { DownloadQueue } from "./store.svelte";

  let { file, queue, title, author, description, disabled = false, preview, blocked = false }: {
    file: Offer;
    title: string;
    author?: string;
    description?: string;
    queue: DownloadQueue;
    disabled?: boolean;
    preview?: (path: string) => void;
    blocked?: boolean;
  } = $props();

  const subtitle = $derived((author ? author + " · " : "") + file.host);
  const job = $derived(queue.find(file));
  const phase = $derived(job?.phase);
  const busy = $derived(phase === "downloading" || phase === "cancelling");
  const retry = $derived(phase === "failed" || phase === "cancelled");
  const percent = $derived(Math.floor((job?.bytes ?? 0) * 100 / file.bytes));
  let expanded = $state(false);

  let closed = false;
  onDestroy(() => { closed = true; });

  async function review() {
    if (!job || blocked || disabled || !preview) return;
    const path = await queue.verify(job, false);
    if (path && !closed) preview(path);
  }
</script>

<div class="transfer">
  <div class="file-row">
    <button type="button" class="details" aria-expanded={expanded} aria-label={"文件信息 " + title + " " + subtitle}
      onclick={() => expanded = !expanded}>
      <IconChevronRight size={14}/>
      <span>
        <strong title={title}>{title}</strong>
        <small title={file.host}>{subtitle}</small>
      </span>
    </button>
    <small class="size">{fmtSize(file.bytes)}</small>
    <small class="status" class:success={phase === "ready"} role="status">
      {#if phase === "queued"}排队中
      {:else if phase === "cancelling"}正在取消
      {:else if phase === "downloading"}{percent === 100 ? "校验中" : percent + "%"}
      {:else if phase === "checking"}复核中
      {:else if phase === "cancelled"}已取消
      {:else if phase === "failed"}未完成
      {:else if phase === "ready"}{job?.cached ? "已复核" : "已校验"}{/if}
    </small>
    <div class="controls">
      {#if job && (phase === "ready" || phase === "checking")}
        <button type="button" class="lm-icon" disabled={disabled || phase === "checking"}
          title="复核后在文件夹中显示" aria-label={"定位文件 " + title} onclick={() => job && queue.verify(job, true)}>
          <IconFolderOpen size={16}/>
        </button>
        {#if preview}
          <button type="button" class="lm-primary" aria-label={"导入预览 " + title}
            disabled={blocked || disabled || phase === "checking"} onclick={review}>导入预览</button>
        {:else}
          <button type="button" class="lm-outline" aria-expanded={expanded} disabled={disabled}
            onclick={() => expanded = !expanded}>{expanded ? "收起说明" : "安装说明"}</button>
        {/if}
      {:else if job && (busy || phase === "queued")}
        <button type="button" class="lm-plain" aria-label={"取消下载 " + title} disabled={phase === "cancelling"}
          onclick={() => job && queue.cancel(job)}>取消</button>
      {:else}
        <button type="button" class="lm-outline" aria-label={(retry ? "重新下载 " : queue.count ? "加入队列 " : "下载 ") + title}
          disabled={disabled} onclick={() => queue.enqueue(file)}>
          {retry ? "重新下载" : queue.count ? "加入队列" : "下载"}
        </button>
      {/if}
    </div>
  </div>
  {#if busy && job}
    <progress aria-label={title + " 下载进度"} max={file.bytes} value={job.bytes}></progress>
  {/if}
  {#if job?.error}<p role="alert">{job.error}</p>{/if}
  {#if expanded}
    <div class="info">
      {#if description}<p>{description}</p>{/if}
      <dl>
        <dt>文件</dt><dd>{file.name}</dd>
        <dt>来源</dt><dd>{file.host}</dd>
        <dt>SHA-256</dt><dd><code>{file.sha256}</code></dd>
        {#if job?.path}<dt>位置</dt><dd>{job.path}</dd>{/if}
      </dl>
    </div>
  {/if}
</div>

<style>
  .transfer { position: relative; border-bottom: 1px solid var(--lm-line); font-size: 13px; }
  .file-row {
    display: grid;
    grid-template-columns: minmax(0,1fr) 76px 68px 132px;
    gap: 10px;
    align-items: center;
    min-height: 64px;
    padding: 8px 6px;
  }
  .file-row:hover { background: var(--lm-hover); }
  .details { min-width: 0; display: flex; align-items: center; gap: 8px; text-align: left; justify-content: start; }
  .details :global(svg) { color: var(--lm-sub); }
  .details[aria-expanded=true] :global(svg) { transform: rotate(90deg); }
  .details > span { min-width: 0; }
  strong, .details small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  strong { color: var(--lm-ink); font-size: 14px; font-weight: 500; }
  .details small { margin-top: 2px; }
  small { font-size: 12px; color: var(--lm-sub); }
  .size, .status { text-align: right; font-variant-numeric: tabular-nums; }
  .success { color: var(--lm-accent); }
  .controls { display: flex; justify-content: end; gap: 4px; }
  .controls button { height: 32px; }
  .controls button:not(.lm-icon) { min-width: 80px; }
  .info { text-align: left; margin: 2px 6px 14px 28px; color: var(--lm-sub); font-size: 12px; line-height: 19px; }
  .info p { margin: 0 0 8px; color: var(--lm-ink); overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: 62px minmax(0, 1fr); gap: 3px 12px; }
  dd { overflow-wrap: anywhere; user-select: text; }
  p[role=alert] { padding: 0 8px 8px 28px; color: var(--lm-bad); font-size: 12px; }
  progress { position: absolute; bottom: -1px; left: 0; height: 2px; width: 100%; appearance: none; }
  progress::-webkit-progress-bar { background: var(--lm-line); }
  progress::-webkit-progress-value { background: var(--lm-accent); }
</style>
