<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import type { CategoryDto, CharacterSummary, WeaponSummary } from "$lib/api";
  import type { ImportBatch } from "$lib/importBatch.svelte";
  import { importTargets, reviewRows, type ImportTarget, type ReviewedRow } from "$lib/importReview";
  import type { ReviewedInstall } from "$lib/install.svelte";
  import { portraitVars } from "$lib/portraits";
  import {
    IconAlertCircle, IconCheckCircle, IconChevronDown, IconClose, IconFolder, IconFolderPlus,
    IconLock, IconPackage, IconRefresh, IconSword, IconTag, IconUpload,
  } from "./icons";
  import ImportTargetMenu from "./ImportTargetMenu.svelte";
  import PortraitImage from "./PortraitImage.svelte";

  let {
    batch, characters, weapons, categories, gameName, gameRunning, revision, dragHover, autoEnable,
    onadd, onconfirm, onclose,
  }: {
    batch: ImportBatch;
    characters: CharacterSummary[];
    weapons: WeaponSummary[];
    categories: CategoryDto[];
    gameName: string;
    gameRunning: boolean;
    autoEnable: boolean;
    revision: number;
    dragHover: boolean;
    onadd: (directory: boolean) => void;
    onconfirm: (entries: ReviewedInstall[]) => void;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let list: HTMLDivElement;
  let allButton = $state<HTMLButtonElement>();
  let picker = $state.raw<{ anchor: HTMLButtonElement; item?: ReviewedRow } | null>(null);
  let filter = $state<"all" | "issues" | "skipped">("all");
  let passwords = $state<Record<string, string>>({});
  let closing = false;
  const targets = $derived(importTargets(characters, weapons, categories));
  const items = $derived(reviewRows(batch.rows, targets, batch.current, batch.occupied));
  const single = $derived(items.length === 1);
  const title = $derived(single ? "导入 Mod" : "批量导入");
  const selected = $derived(items.filter(({ row }) => row.selected));
  const issues = $derived(selected.filter((item) => item.issue));
  const skipped = $derived(items.filter(({ row }) => !row.selected));
  const pending = $derived(items.filter((item) => item.pending).length);
  const visible = $derived(filter === "issues" ? issues : filter === "skipped" ? skipped : items);
  const checked = $derived(visible.filter(({ row }) => row.selected));
  const editable = $derived(checked.filter(({ row }) => row.stage === "ready"));
  const blocked = $derived(gameRunning || batch.checking || !!batch.checkError ||
    !selected.length || selected.some((item) => !item.ready));

  $effect(() => {
    void revision;
    const running = gameRunning;
    untrack(() => { void batch.refresh(running); });
  });

  let previousCount = 0;
  $effect(() => {
    const firstNew = previousCount;
    previousCount = batch.rows.length;
    if (!firstNew || firstNew >= previousCount) return;
    // 新条目在「待处理」或「已跳过」中可能不可见，追加时定位到第一条新来源。
    picker = null;
    filter = "all";
    void tick().then(() => {
      if (!closing) list?.querySelectorAll(".entry")[firstNew]?.scrollIntoView?.({ block: "nearest" });
    });
  });

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      closing = true;
      if (dialog?.open) dialog.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  });

  function close() {
    if (closing) return;
    closing = true;
    if (dialog.open) dialog.close();
    onclose();
  }

  function selectFilter(next: typeof filter) {
    filter = next;
    list.scrollTop = 0;
  }

  function checkAll(value: boolean) {
    for (const item of visible) item.row.selected = value;
  }

  function onlyReady() {
    // 只从本次已勾选的范围移除问题项，不能恢复用户主动跳过的文件。
    for (const item of issues) item.row.selected = false;
    selectFilter("all");
    allButton?.focus();
  }

  function openPicker(event: MouseEvent, item?: ReviewedRow) {
    const anchor = event.currentTarget as HTMLButtonElement;
    picker = picker?.anchor === anchor ? null : { anchor, item };
  }

  async function dismissPicker(restore: boolean) {
    const anchor = picker?.anchor;
    picker = null;
    if (!restore || !anchor) return;
    await tick();
    if (anchor.isConnected && !anchor.disabled) anchor.focus({ preventScroll: true });
    else if (allButton) allButton.focus({ preventScroll: true });
  }

  function assign(id: string) {
    const affected = picker?.item ? [picker.item] : editable;
    for (const item of affected) item.row.manual = id;
    void dismissPicker(true);
  }

  function unlock(item: ReviewedRow) {
    const path = item.row.path;
    if (gameRunning || !passwords[path]) return;
    batch.retry(item.row, passwords[path]);
    delete passwords[path];
  }

  function submit() {
    if (blocked || closing) return;
    const entries = batch.take(items);
    if (entries.length) onconfirm(entries);
  }
</script>

{#snippet avatar(target: ImportTarget)}
  <span class="lm-avatar" style={portraitVars(target.image)} aria-hidden="true">
    {#if target.group === "分类"}
      <IconTag />
    {:else}
      <PortraitImage image={target.image} game={batch.context.game} kind={target.group === "武器" ? "weapon" : "character"}>
        {#if target.group === "武器"}<IconSword />{:else}{target.label.slice(0, 1)}{/if}
      </PortraitImage>
    {/if}
  </span>
{/snippet}

<dialog
  bind:this={dialog} class="lm-dialog import-review" class:single aria-label={title}
  onclose={close}
  oncancel={(e) => {
    e.preventDefault();
    if (picker) void dismissPicker(true);
    else close();
  }}
>
  <header>
    <h2>{title}</h2>
    <span class="game">{gameName}</span>
    <div class="source-actions">
      <button class="lm-outline" type="button" disabled={gameRunning} onclick={() => onadd(false)}>
        <IconPackage />添加压缩包
      </button>
      <button class="lm-outline" type="button" disabled={gameRunning} onclick={() => onadd(true)}>
        <IconFolderPlus />添加文件夹
      </button>
      <button class="lm-icon" aria-label={"关闭" + title} type="button" onclick={close}><IconClose /></button>
    </div>
  </header>

  {#if gameRunning || batch.checkError || batch.notice}
    <div class="notice" role="status">
      {#if gameRunning}
        游戏运行中，退出后可继续导入。已保留当前选择。
      {:else if batch.checkError}
        <span>{batch.checkError}</span>
        <button type="button" class="lm-plain" onclick={() => batch.refresh(false)}>重新检查</button>
      {:else}
        <span>{batch.notice}</span>
        <button class="lm-icon" type="button" aria-label="关闭提示" onclick={() => (batch.notice = "")}><IconClose /></button>
      {/if}
    </div>
  {/if}

  {#if items.length > 1}
    <div class="toolbar">
      <div class="filters" role="group" aria-label="筛选导入项">
        <button bind:this={allButton} type="button" aria-pressed={filter === "all"} onclick={() => selectFilter("all")}>全部 <span>{items.length}</span></button>
        <button type="button" aria-pressed={filter === "issues"} onclick={() => selectFilter("issues")}>待处理 <span>{issues.length}</span></button>
        <button type="button" aria-pressed={filter === "skipped"} onclick={() => selectFilter("skipped")}>已跳过 <span>{skipped.length}</span></button>
      </div>
      <div class="tools">
        {#if editable.some((item) => item.row.manual)}
          <button type="button" class="lm-plain" title="将当前筛选中勾选的项目恢复为识别结果"
            onclick={() => {
              for (const item of editable) item.row.manual = null;
              allButton?.focus();
            }}
          >恢复识别</button>
        {/if}
        {#if filter !== "skipped" && issues.length && selected.some((item) => item.ready) && !pending}
          <button type="button" class="lm-plain skip" onclick={onlyReady}>跳过待处理项</button>
        {/if}
        <button
          class="lm-plain" type="button" disabled={!editable.length}
          aria-haspopup="listbox" aria-expanded={!!picker && !picker.item}
          title="只修改当前筛选中已勾选且分析成功的项目" onclick={(e) => openPicker(e)}
        >设置目标{editable.length ? " (" + editable.length + ")" : ""}<IconChevronDown /></button>
      </div>
    </div>
  {/if}

  <div class="import-list" bind:this={list} role="group" aria-label="导入清单"
    style:--row-count={items.length || undefined}>
    {#if items.length}
      <div class="table-row table-head">
        {#if !single}
          <input type="checkbox" aria-label="全选当前列表" disabled={!visible.length}
            checked={!!visible.length && checked.length === visible.length}
            indeterminate={!!checked.length && checked.length < visible.length}
            onchange={(event) => checkAll(event.currentTarget.checked)}
          />
        {/if}
        <span>来源</span><span>安装目标</span><span>状态</span>
      </div>
    {/if}
    {#each visible as item (item.row.path)}
      {@const row = item.row}
      {@const warnings = row.preview?.warnings ?? []}
      {@const detail = item.issue === "批内重名" ? "同批次有相同目标与名称，请改目标或只选一项"
        : item.issue === "库内重名" ? "该目标下已存在同名 Mod，请改目标或跳过"
        : warnings[0] ?? item.detail}
      <div class="table-row entry" class:skipped={!row.selected}>
        {#if !single}
          <input
            type="checkbox" checked={row.selected} aria-label={"导入 " + row.fileName + (item.parent ? "，来自 " + item.parent : "")}
            onchange={(event) => { row.selected = event.currentTarget.checked; }}
          />
        {/if}
        <div class="source">
          <span class="file-icon" aria-hidden="true">
            {#if row.preview?.folder}<IconFolder />{:else if row.stage === "locked"}<IconLock />{:else}<IconPackage />{/if}
          </span>
          <div>
            <div class="source-name">
              <strong title={row.path}>{row.fileName}</strong>
              {#if item.parent}<span title={row.path} dir="rtl"><bdi>{item.parent}</bdi></span>{/if}
            </div>
            <small class:caution={!!warnings.length} title={[row.path, item.detail, ...warnings].join("\n")}>{detail}</small>
          </div>
        </div>

        {#if row.stage === "ready"}
          <button
            type="button" class="target" class:unset={!item.target} disabled={!row.selected}
            aria-label={row.fileName + " 的安装目标，" + (item.target?.label ?? "选择目标") + (item.parent ? "，来自 " + item.parent : "")}
            aria-haspopup="listbox" aria-expanded={picker?.item?.row === row}
            onclick={(e) => openPicker(e, item)}
          >
            {#if item.target}{@render avatar(item.target)}{/if}
            <span>{item.target?.label ?? "选择目标"}</span>
            <IconChevronDown />
          </button>
        {:else if row.stage === "locked" && row.selected}
          <form class="unlock" onsubmit={(e) => { e.preventDefault(); unlock(item); }}>
            <input type="password" aria-label={row.fileName + " 的密码"} placeholder="压缩包密码" autocomplete="off"
              disabled={gameRunning} bind:value={passwords[row.path]} />
            <button type="submit" disabled={gameRunning || !passwords[row.path]}>验证</button>
          </form>
        {:else if row.stage === "error" && row.selected}
          <button type="button" class="lm-plain retry" disabled={gameRunning} onclick={() => batch.retry(row)}><IconRefresh />重新分析</button>
        {:else}
          <span class="dash">—</span>
        {/if}

        <span class="status" class:attention={row.selected && (!!item.issue || !!warnings.length)}>
          {#if !row.selected}已跳过
          {:else if item.pending}{row.stage === "reading" ? "分析中" : "等待分析"}
          {:else if item.issue}<IconAlertCircle />{item.issue}
          {:else if warnings.length}<IconAlertCircle />部分未解压
          {:else}<IconCheckCircle />可导入{/if}
        </span>
      </div>
    {:else}
      <div class="empty">
        {#if !items.length}
          <IconUpload />
          <strong>将压缩包或文件夹拖到这里</strong>
          <p>支持 ZIP、7z 和 RAR。确认后才会写入仓库。</p>
        {:else}
          <p>{filter === "issues" ? "没有待处理的项目" : "没有跳过的项目"}</p>
          <button type="button" class="lm-plain" onclick={() => selectFilter("all")}>查看全部</button>
        {/if}
      </div>
    {/each}
  </div>
  <footer>
    <div class="summary" role="status" aria-live="polite">
      {#if single}
        {#if pending}正在分析来源…{:else if issues.length}请先处理上方提示{:else if autoEnable}安装后自动启用{:else}确认后写入仓库{/if}
      {:else if items.length}
        已选 <strong>{selected.length}</strong> 项
        {#if batch.checking} · 正在核对仓库
        {:else if pending} · 已分析 {items.length - pending} / {items.length}
        {:else if issues.length} · <span class="caution">{issues.length} 项待处理</span>
        {:else if skipped.length} · 跳过 {skipped.length} 项{/if}
        {#if autoEnable} · 安装后自动启用{/if}
      {:else}
        可分次添加多个来源
      {/if}
    </div>
    <button type="button" class="lm-outline" onclick={close}>取消</button>
    <button type="button" class="lm-primary" disabled={blocked} onclick={submit}>
      {single ? "确认导入" : selected.length ? "导入 " + selected.length + " 项" : "导入"}
    </button>
  </footer>
  {#if picker}
    <ImportTargetMenu
      anchor={picker.anchor} {targets} selected={picker.item?.target?.id}
      current={batch.current} candidates={picker.item?.candidates ?? []}
      {avatar} onpick={assign} onclose={dismissPicker}
    />
  {/if}
  {#if dragHover}
    <div class="drop" role="status"><IconUpload />松开以添加到清单</div>
  {/if}
</dialog>

<style>
  .import-review {
    --inset: min(var(--lm-edge), 24px);
    width: min(856px, 95vw);
    max-height: min(760px, calc(100dvh - 56px));
    padding: 0;
    border-radius: 16px;
    overflow: hidden;
    user-select: none;
  }
  .import-review[open] { display: flex; flex-direction: column; }
  .import-review.single { width: min(704px, 95vw); }
  .import-review.single header, .import-review:has(.empty):not(:has(.toolbar)) header { padding-bottom: 18px; }
  .single .table-row { grid-template-columns: minmax(0, 1fr) 192px 104px; }
  .import-review header, .toolbar, .import-review footer, .notice {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: none;
    margin: 0;
    padding-inline: var(--inset);
  }
  .import-review header { padding-block: 20px 10px; justify-content: flex-start; }
  .game { color: var(--lm-sub); font-size: 13px; }
  .source-actions, .tools, .filters { display: flex; align-items: center; gap: 8px; }
  .source-actions { margin-left: auto; }
  .source-actions button { height: 32px; }
  .notice {
    margin: 8px var(--inset);
    padding: 4px 12px;
    min-height: 36px;
    border-radius: var(--lm-r);
    font-size: 13px;
    background: var(--lm-inset);
    color: var(--lm-warn);
  }
  .notice button { margin-left: auto; flex-shrink: 0; height: 28px; }
  .toolbar { justify-content: space-between; min-height: 48px; }
  .filters { gap: 24px; }
  .filters button {
    height: 48px;
    font-size: 13px;
    gap: 6px;
    position: relative;
    color: var(--lm-sub);
  }
  .filters button[aria-pressed=true] { color: var(--lm-ink); font-weight: 600; }
  .filters button[aria-pressed=true]::after {
    content: "";
    position: absolute;
    inset: auto 0 0;
    height: 2px;
    background: var(--lm-accent);
  }
  .filters button:hover { color: var(--lm-ink); }
  .filters button span { font-size: 12px; color: var(--lm-sub); }
  .tools { gap: 2px; margin-right: -8px; }
  .tools button, .retry { padding-inline: 8px; height: 30px; gap: 5px; }
  .tools .skip { color: var(--lm-accent); }
  .import-list {
    --row-height: 64px;
    /* 切换筛选和逐条修正时保持表格的边线与工具栏位置。 */
    height: calc(38px + var(--row-count) * var(--row-height));
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-gutter: stable;
    scroll-padding-block: 38px 8px;
    border-block: 1px solid var(--lm-line);
  }
  .table-row {
    display: grid;
    align-items: center;
    grid-template-columns: 16px minmax(0, 1fr) minmax(170px, 27%) minmax(104px, 15%);
    column-gap: var(--lm-gutter);
    padding-inline: var(--inset) calc(var(--inset) - var(--lm-scrollbar));
  }
  .table-row input[type=checkbox] {
    width: 16px;
    height: 16px;
    margin: 0;
    cursor: pointer;
    accent-color: var(--lm-accent);
    outline-offset: 3px;
  }
  .table-head {
    font-size: 12px;
    color: var(--lm-sub);
    height: 36px;
    position: sticky;
    top: 0;
    background: var(--lm-inset);
    z-index: 1;
  }
  .entry { min-height: var(--row-height); padding-block: 10px; font-size: 13px; }
  .entry + .entry { border-top: 1px solid var(--lm-line); }
  .entry:hover, .entry:has(.target[aria-expanded=true]) { background: var(--lm-hover); }
  .source { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .file-icon { display: grid; place-items: center; color: var(--lm-sub); }
  .file-icon :global(svg) { width: 20px; height: 20px; }
  .source > div { min-width: 0; display: grid; gap: 2px; }
  .source-name { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
  .source-name > span {
    max-width: 45%;
    color: var(--lm-sub);
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .source strong, .source small, .target > span:last-of-type {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .source strong { font-weight: 500; color: var(--lm-ink); }
  .source small { font-size: 12px; line-height: 18px; }
  .skipped .source strong, .dash, .unset { color: var(--lm-sub); }
  .target, .unlock {
    display: flex;
    gap: 8px;
    height: 36px;
    padding: 0 9px;
    justify-content: flex-start;
    align-items: center;
    min-width: 0;
    border: 1px solid var(--lm-border);
    background: var(--lm-control);
    border-radius: var(--lm-r);
  }
  .target:not(:disabled):hover { border-color: var(--lm-control-border); }
  .target[aria-expanded=true], .unlock:focus-within { border-color: var(--lm-accent); }
  .target :global(> svg) { margin-left: auto; color: var(--lm-sub); }
  .lm-avatar {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    font-size: 12px;
  }
  .unlock input { min-width: 0; width: 100%; outline: none; }
  .unlock button { color: var(--lm-accent); height: 30px; }
  .retry { justify-self: start; color: var(--lm-accent); }
  .status { font-size: 13px; display: flex; align-items: center; gap: 7px; color: var(--lm-sub); }
  .status :global(svg) { color: var(--lm-accent); }
  .attention, .attention :global(svg), .caution { color: var(--lm-warn); }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: min(224px, 35vh);
    gap: 6px;
  }
  .empty :global(svg), .drop :global(svg) { color: var(--lm-sub); width: 28px; height: 28px; margin-bottom: 8px; }
  .table-head + .empty { min-height: min(172px, calc(100% - 36px)); }
  .import-review footer { padding-block: 16px; gap: 8px; }
  .summary { margin-right: auto; font-size: 13px; color: var(--lm-sub); }
  .summary strong { color: var(--lm-ink); }
  .import-review footer .lm-primary { min-width: 112px; }
  .drop {
    position: absolute;
    inset: 8px;
    display: grid;
    place-content: center;
    justify-items: center;
    border: 2px dashed var(--lm-accent);
    border-radius: var(--lm-card-radius);
    background: color-mix(in srgb, var(--lm-panel) 94%, transparent);
    font-weight: 600;
    z-index: 2;
    pointer-events: none;
  }
  @media (max-height: 740px) {
    .import-review header { padding-block: 14px 4px; }
    .toolbar, .filters button { height: 42px; min-height: 42px; }
    .import-review footer { padding-block: 12px; }
    .import-list { --row-height: 58px; }
    .entry { padding-block: 8px; }
  }
  @media (max-width: 760px) {
    .import-review { --inset: 16px; }
    .filters { gap: 14px; }
    .file-icon, .game { display: none; }
    .table-row { grid-template-columns: 16px minmax(0, 1fr) minmax(148px, 30%) 86px; }
  }
</style>
