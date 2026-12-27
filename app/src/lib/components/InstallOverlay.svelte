<script lang="ts">
  import {
    dismissInstall,
    retryInstall,
    startInstallWithCategory,
    submitInstallPassword,
    undoInstall,
    type InstallJob,
  } from "$lib/install.svelte";
  import type { CategoryDto, CharacterSummary, WeaponSummary } from "$lib/api";
  import { weaponTypeLabel } from "$lib/elements";
  import {
    IconCheckCircle,
    IconAlertCircle,
    IconLock,
    IconPackage,
  } from "$lib/components/icons";

  let {
    jobs,
    characters,
    weapons = [],
    categories,
    gameRunning = false,
    onInstalled,
  }: {
    jobs: InstallJob[];
    characters: CharacterSummary[];
    weapons?: WeaponSummary[];
    categories: CategoryDto[];
    gameRunning?: boolean;
    onInstalled: () => void;
  } = $props();

  let passwords = $state<Record<number, string>>({});

  // 每个待分类 job 的选择状态：大类与角色/武器
  let pick = $state<Record<number, { scope: string | null; character: string | null }>>({});
  let weaponQueries = $state<Record<number, string>>({});
  const hasWeapons = $derived(weapons.length > 0);

  /** 固定分类（kind 非空），用于「选分类」面板的大类选项。 */
  let fixedTypes = $derived(
    categories.filter((c) => c.kind != null).sort((a, b) => a.ord - b.ord),
  );

  function displayName(internal: string): string {
    const char = characters.find((c) => c.internal_name === internal);
    if (char) return char.display_name;
    const weapon = weapons.find((w) => w.internal_name === internal);
    if (weapon) return weapon.display_name;
    if (hasWeapons && (internal === "weapon" || internal === "weapons" || internal === "others")) {
      return weapons.find((w) => w.internal_name === "others")?.display_name ?? "未归属武器 / 通用";
    }
    return internal;
  }

  function setWeapon(job: InstallJob, internal: string | null) {
    pick[job.id] = { scope: "weapon", character: internal };
  }

  function weaponsFor(job: InstallJob): WeaponSummary[] {
    const q = (weaponQueries[job.id] ?? "").trim().toLowerCase();
    if (!q) return weapons;
    return weapons.filter(
      (w) =>
        w.display_name.toLowerCase().includes(q) ||
        w.internal_name.toLowerCase().includes(q) ||
        weaponTypeLabel(w.weapon_type).toLowerCase().includes(q),
    );
  }

  function scopeOf(job: InstallJob): string | null {
    return pick[job.id]?.scope ?? null;
  }
  function charPicked(job: InstallJob): string | null {
    return pick[job.id]?.character ?? null;
  }

  function setScope(job: InstallJob, scope: string | null) {
    pick[job.id] = { scope, character: null };
  }
  function setChar(job: InstallJob, c: string) {
    pick[job.id] = { scope: "character", character: c };
  }

  /** 确认分类并开始安装。 */
  function confirmPick(job: InstallJob) {
    if (gameRunning) return;
    const s = scopeOf(job);
    if (s === "character") {
      const c = charPicked(job);
      if (c) startInstallWithCategory(job, c, onInstalled);
    } else if (s === "weapon" && hasWeapons) {
      startInstallWithCategory(job, charPicked(job) || "weapon", onInstalled);
    } else if (s) {
      startInstallWithCategory(job, s, onInstalled);
    }
    delete pick[job.id];
  }

  // 自动超时关闭已完成任务（3.5 秒后自动淡出消失，无需手动点击）
  $effect(() => {
    const doneJobs = jobs.filter((j) => j.stage === "done");
    if (doneJobs.length > 0) {
      const timers = doneJobs.map((j) =>
        setTimeout(() => {
          dismissInstall(j);
        }, 3500)
      );
      return () => {
        timers.forEach((t) => clearTimeout(t));
      };
    }
  });
</script>

{#if jobs.length > 0}
  <div class="install-overlay lm-install" aria-live="polite">
    <div class="lm-install-panel">
      {#each jobs as job (job.id)}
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
            {:else}
              <IconPackage size={16} class="lm-install-accent" />
            {/if}
            <span class="lm-install-name" title={job.fileName}>{job.fileName}</span>

            {#if job.stage === "pick-category"}
              <span class="lm-install-state">选择分类…</span>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                onclick={() => dismissInstall(job)}
              >关闭</button>
            {:else if job.stage === "installing"}
              <span class="lm-install-state">正在安装…</span>
              <button
                type="button"
                class="lm-outline lm-install-btn"
                onclick={() => {
                  delete passwords[job.id];
                  dismissInstall(job);
                }}
              >关闭</button>
            {:else if job.stage === "needs-password"}
              <input
                class="lm-field lm-install-pw"
                placeholder="压缩包密码"
                aria-label="压缩包密码"
                type="password"
                disabled={gameRunning}
                bind:value={passwords[job.id]}
                onkeydown={(e) => {
                  if (!gameRunning && e.key === "Enter" && passwords[job.id]) {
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
                disabled={gameRunning}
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
                disabled={gameRunning}
                onclick={() => {
                  if (job.undoFailed) void undoInstall(job, onInstalled);
                  else retryInstall(job, onInstalled);
                }}
              >{job.undoFailed ? "重试撤销" : "重试"}</button>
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

          {#if job.stage === "pick-category"}
            <div class="lm-install-pick">
              <div class="lm-install-chips">
                <button
                  type="button"
                  class="lm-outline lm-install-chip"
                  aria-pressed={scopeOf(job) === "character"}
                  onclick={() => setScope(job, "character")}
                >角色</button>
                {#each fixedTypes as t (t.id)}
                  <button
                    type="button"
                    class="lm-outline lm-install-chip"
                    aria-pressed={scopeOf(job) === t.kind}
                    onclick={() => setScope(job, t.kind)}
                  >{t.name}</button>
                {/each}
              </div>
              {#if scopeOf(job) === "character"}
                <div class="lm-install-chars">
                  {#each characters as c (c.internal_name)}
                    <button
                      type="button"
                      class="lm-outline lm-install-char"
                      aria-pressed={charPicked(job) === c.internal_name}
                      onclick={() => setChar(job, c.internal_name)}
                    >{c.display_name}</button>
                  {/each}
                </div>
              {:else if scopeOf(job) === "weapon" && hasWeapons}
                <div class="lm-install-weapons">
                  <input
                    type="search"
                    class="lm-field lm-install-wsearch"
                    placeholder="搜索武器…"
                    aria-label="搜索武器"
                    value={weaponQueries[job.id] ?? ""}
                    oninput={(e) => (weaponQueries[job.id] = (e.currentTarget as HTMLInputElement).value)}
                  />
                  <div class="lm-install-chars lm-install-weaponlist">
                    <button
                      type="button"
                      class="lm-outline lm-install-char"
                      aria-pressed={charPicked(job) === null}
                      onclick={() => setWeapon(job, null)}
                    >未归属武器 / 通用</button>
                    {#each weaponsFor(job) as w (w.internal_name)}
                      <button
                        type="button"
                        class="lm-outline lm-install-char"
                        aria-pressed={charPicked(job) === w.internal_name}
                        title={`${w.display_name}${w.weapon_type ? ` · ${weaponTypeLabel(w.weapon_type)}` : ""}`}
                        onclick={() => setWeapon(job, w.internal_name)}
                      >{w.display_name}</button>
                    {/each}
                  </div>
                </div>
              {/if}
              <div class="lm-install-actions">
                <button
                  type="button"
                  class="lm-primary lm-install-btn"
                  disabled={gameRunning || !(scopeOf(job) && (scopeOf(job) !== "character" || charPicked(job)))}
                  onclick={() => confirmPick(job)}
                >安装</button>
              </div>
            </div>
          {/if}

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
    width: 460px;
    max-width: 92vw;
    max-height: 75vh;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    background: var(--lm-raise);
    border: 1px solid var(--lm-border);
    border-radius: 12px;
    box-shadow: var(--lm-shadow);
    user-select: none;
  }
  .lm-install-job {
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
  :global(.lm-install-accent) {
    color: var(--lm-accent);
  }
  .lm-install-done {
    flex: none;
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
  .lm-install-pick {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 10px;
    background: var(--lm-panel);
    border: 1px solid var(--lm-line);
  }
  .lm-install-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .lm-install-chip {
    height: 27px;
    padding: 0 10px;
    font-size: 12px;
  }
  .lm-install-chars {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    max-height: 168px;
    overflow-y: auto;
    padding-top: 8px;
    border-top: 1px solid var(--lm-line);
  }
  .lm-install-char {
    height: 24px;
    padding: 0 8px;
    font-size: 11px;
  }
  .lm-install-chip[aria-pressed="true"],
  .lm-install-char[aria-pressed="true"] {
    border-color: color-mix(in srgb, var(--lm-accent) 55%, transparent);
    color: var(--lm-accent);
    background: var(--lm-selected);
    font-weight: 600;
    opacity: 1;
  }
  .lm-install-weapons {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding-top: 8px;
    border-top: 1px solid var(--lm-line);
  }
  .lm-install-wsearch {
    height: 30px;
    font-size: 12px;
    padding: 0 10px;
    background: var(--lm-canvas);
  }
  .lm-install-weaponlist {
    padding-top: 0;
    border-top: none;
  }
  .lm-install-actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }
  .lm-install-warning {
    margin: 0;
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
