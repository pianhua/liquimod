<script lang="ts">
  import {
    dismissInstall,
    importProgress,
    retryInstall,
    submitInstallPassword,
    undoInstall,
    type InstallJob,
  } from "$lib/install.svelte";
  import type { CategoryDto, CharacterSummary, WeaponSummary } from "$lib/api";
  import {
    IconChevronDown,
    IconClose,
    IconCheckCircle,
    IconAlertCircle,
    IconLock,
  } from "$lib/components/icons";

  let {
    jobs,
    characters,
    weapons = [],
    categories,
    gameRunning = false,
    onInstalled,
    onreview,
  }: {
    jobs: InstallJob[];
    characters: CharacterSummary[];
    weapons?: WeaponSummary[];
    categories: CategoryDto[];
    gameRunning?: boolean;
    onInstalled: () => void;
    onreview?: (job: InstallJob) => void;
  } = $props();

  let passwords = $state<Record<number, string>>({});

  let expandedId = $state<number | null>(null);
  const expanded = $derived(expandedId === importProgress.id);
  const batchJobs = $derived(jobs.filter((job) => job.batchId === importProgress.id));
  const summary = $derived(importProgress.total > 1 && (importProgress.active || batchJobs.length > 0));
  const unresolved = $derived(batchJobs.filter((job) => job.stage === "error" || job.stage === "needs-password").length);
  const warned = $derived(batchJobs.filter((job) => job.stage === "done" && job.warnings.length > 0).length);
  const remaining = $derived(importProgress.total - importProgress.completed);
  const visible = $derived(summary && !expanded
    ? jobs.filter((job) => job.batchId !== importProgress.id)
    : jobs);

  function closeResults() {
    for (const job of batchJobs) {
      delete passwords[job.id];
      dismissInstall(job);
    }
  }

  const hasWeapons = $derived(weapons.length > 0);

  function displayName(internal: string): string {
    const category = categories.find((c) => c.kind === internal && internal !== "weapon");
    if (category) return category.name;
    const char = characters.find((c) => c.internal_name === internal);
    if (char) return char.display_name;
    const weapon = weapons.find((w) => w.internal_name === internal);
    if (weapon) return weapon.display_name;
    if (hasWeapons && (internal === "weapon" || internal === "weapons" || internal === "others")) {
      return weapons.find((w) => w.internal_name === "others")?.display_name ?? "未归属武器 / 通用";
    }
    return internal;
  }

  // 展开明细时保留撤销入口。警告与失败的结果需由用户关闭。
  $effect(() => {
    const doneJobs = jobs.filter((j) => j.stage === "done" && !j.busy && !j.warnings.length &&
      !(summary && j.batchId === importProgress.id && (importProgress.active || expanded)));
    if (doneJobs.length > 0) {
      const timers = doneJobs.map((j) =>
        setTimeout(() => {
          dismissInstall(j);
        }, j.batchId ? 6500 : 3500)
      );
      return () => {
        timers.forEach((t) => clearTimeout(t));
      };
    }
  });
</script>

{#if jobs.length > 0 || importProgress.active}
  <div class="install-overlay lm-install" aria-live="polite">
    <div class="lm-install-panel">
      {#if summary}
        <div class="lm-batch-progress">
          {#if importProgress.active}
            <span class="lm-spinner" aria-hidden="true"></span>
            <strong>正在导入 {Math.min(importProgress.completed + 1, importProgress.total)} / {importProgress.total}</strong>
          {:else}
            {#if unresolved || warned || remaining}<IconAlertCircle class="lm-install-warn" />{:else}<IconCheckCircle class="lm-install-ok" />{/if}
            <strong>
              已导入 {importProgress.installed} 项
              {#if unresolved} · {unresolved} 项需处理{/if}
              {#if warned} · {warned} 项有提醒{/if}
              {#if remaining} · {remaining} 项未开始{/if}
            </strong>
          {/if}
          {#if importProgress.active && remaining > 1}
            <button
              type="button" class="lm-outline lm-install-btn" disabled={importProgress.stop}
              onclick={() => (importProgress.stop = true)}
            >{importProgress.stop ? "当前项完成后停止" : "停止后续导入"}</button>
          {/if}
          <button type="button" class="lm-plain lm-install-btn" aria-expanded={expanded}
            onclick={() => (expandedId = expanded ? null : importProgress.id)}
          >{expanded ? "收起" : "查看明细"}<IconChevronDown /></button>
          {#if !importProgress.active}
            <button type="button" class="lm-icon" aria-label="关闭批量导入结果" disabled={batchJobs.some((job) => job.busy)}
              onclick={closeResults}><IconClose /></button>
          {/if}
        </div>
      {/if}
      {#each visible as job (job.id)}
        <div class="lm-install-job">
          <div class="lm-install-head">
            {#if job.stage === "installing"}
              <span class="lm-spinner" aria-hidden="true"></span>
            {:else if job.stage === "done"}
              <IconCheckCircle size={16} class="lm-install-ok" />
            {:else if job.stage === "error"}
              <IconAlertCircle size={16} class="lm-install-bad" />
            {:else if job.stage === "needs-password"}
              <IconLock size={16} class="lm-install-warn" />
            {/if}
            <span class="lm-install-name" title={job.fileName}>{job.fileName}</span>

            {#if job.stage === "installing"}
              <span class="lm-install-state">正在安装…</span>
              {#if !job.review}
                <button type="button" class="lm-outline lm-install-btn"
                  onclick={() => dismissInstall(job)}
                >关闭</button>
              {/if}
            {:else if job.stage === "needs-password"}
              <input
                class="lm-field lm-install-pw"
                placeholder="压缩包密码"
                aria-label="压缩包密码"
                type="password"
                disabled={gameRunning}
                bind:value={passwords[job.id]}
                onkeydown={(e) => {
                  if (!gameRunning && !e.isComposing && e.key === "Enter" && passwords[job.id]) {
                    const pw = passwords[job.id];
                    submitInstallPassword(job, pw, onInstalled);
                    delete passwords[job.id];
                  }
                }}
              />
              <button
                type="button"
                class="lm-primary lm-install-btn"
                disabled={gameRunning}
                onclick={() => {
                  const pw = passwords[job.id] ?? "";
                  submitInstallPassword(job, pw, onInstalled);
                  delete passwords[job.id];
                }}
              >确认</button>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                onclick={() => {
                  delete passwords[job.id];
                  dismissInstall(job);
                }}
              >关闭</button>
            {:else if job.stage === "done"}
              <span class="lm-install-done">已安装到 {displayName(job.character ?? "")}</span>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                disabled={gameRunning || job.busy || importProgress.active}
                onclick={() => undoInstall(job, onInstalled)}
              >撤销</button>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                onclick={() => {
                  delete passwords[job.id];
                  dismissInstall(job);
                }}
              >关闭</button>
            {:else if job.stage === "error"}
              <span class="lm-install-error">{job.message}</span>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                disabled={gameRunning || job.busy || (importProgress.active && !!job.review)}
                onclick={() => {
                  if (job.undoFailed) void undoInstall(job, onInstalled);
                  else if (job.review && onreview) {
                    onreview(job);
                    dismissInstall(job);
                  } else retryInstall(job, onInstalled);
                }}
              >{job.undoFailed ? "重试撤销" : job.review && onreview ? "重新核对" : "重试"}</button>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                onclick={() => {
                  delete passwords[job.id];
                  dismissInstall(job);
                }}
              >关闭</button>
            {/if}
          </div>

          {#if gameRunning && job.stage !== "installing" && job.stage !== "done"}
            <p class="lm-install-warning">游戏运行中，退出后可继续安装。</p>
          {/if}

          {#if job.warnings.length > 0}
            {#each job.warnings as w}
              <p class="lm-install-warning">{w}</p>
            {/each}
          {/if}
        </div>
      {/each}
    </div>
  </div>
{/if}

<style>
  .install-overlay {
    position: fixed;
    right: 24px;
    bottom: 24px;
    z-index: 50;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 10px;
    pointer-events: none;
  }
  .lm-install-panel {
    pointer-events: auto;
    width: 476px;
    max-width: 92vw;
    max-height: calc(100vh - 96px);
    overscroll-behavior: contain;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--lm-raise);
    border: 1px solid var(--lm-border);
    border-radius: var(--lm-sheet-radius);
    animation: lm-present .18s var(--lm-ease);
    box-shadow: var(--lm-shadow);
    user-select: none;
  }
  .lm-install-job + .lm-install-job {
    border-top: 1px solid var(--lm-border);
    padding-top: 12px;
  }
  .lm-batch-progress {
    display: flex;
    align-items: center;
    gap: 8px;
    position: sticky;
    top: -16px;
    padding: 12px 0;
    margin-block: -12px;
    min-height: 54px;
    flex: none;
    background: var(--lm-raise);
    font-size: 13px;
    z-index: 1;
  }
  .lm-batch-progress strong { flex: 1; min-width: 0; }
  .lm-batch-progress .lm-icon { width: 28px; height: 28px; }
  .lm-batch-progress .lm-plain { gap: 4px; }
  .lm-batch-progress [aria-expanded=true] :global(svg) { transform: rotate(180deg); }
  .lm-batch-progress + .lm-install-job { border-top: 1px solid var(--lm-line); padding-top: 12px; }
  .lm-install-job {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lm-install-head {
    display: flex;
    align-items: center;
    gap: 9px;
    min-height: 34px;
    flex-wrap: wrap;
  }
  .lm-install-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 600;
    color: var(--lm-ink);
  }
  .lm-install-state {
    flex: none;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-install-btn {
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
    flex: none;
  }
  :global(.lm-install-ok) {
    color: var(--lm-accent);
  }
  :global(.lm-install-bad) {
    color: var(--lm-bad);
  }
  :global(.lm-install-warn) {
    color: var(--lm-warn);
  }
  .lm-install-done {
    max-width: 42%;
    overflow-wrap: anywhere;
    font-size: 12px;
    font-weight: 500;
    color: var(--lm-accent);
  }
  .lm-install-error {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    font-weight: 500;
    color: var(--lm-bad);
    overflow-wrap: anywhere;
  }
  .lm-install-pw {
    width: 132px;
    height: 30px;
    flex: none;
    font-size: 12px;
    padding: 0 10px;
    background: var(--lm-canvas);
  }
  .lm-install-warning {
    margin: 0;
    padding-left: 25px;
    overflow-wrap: anywhere;
    font-size: 12px;
    color: var(--lm-warn);
  }
  .lm-spinner {
    width: 15px;
    height: 15px;
    flex: none;
    border-radius: 999px;
    border: 2px solid var(--lm-border);
    border-top-color: var(--lm-accent);
    animation: lm-install-spin 0.8s linear infinite;
  }
  @keyframes lm-install-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
