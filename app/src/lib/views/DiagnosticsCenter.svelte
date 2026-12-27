<script lang="ts">
  import { onMount } from "svelte";
  import {
    api,
    type DiagnosticsCenterDto,
    type DiagnosticCheckDto,
    type ModDeploymentState,
    type ModDiagnosticDto,
  } from "$lib/api";
  import { toast, toastError } from "$lib/toast.svelte";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import {
    IconAlertCircle,
    IconAlertTriangle,
    IconCheckCircle,
    IconChevronDown,
    IconClock,
    IconFolderOpen,
    IconInfo,
    IconRefresh,
    IconSearch,
    IconShieldCheck,
    IconWrench,
  } from "$lib/components/icons";

  let {
    onback,
    onchanged,
  }: {
    onback: () => void;
    onchanged: () => void;
  } = $props();

  type ModFilter = "all" | "attention" | "enabled" | "external";

  let report = $state<DiagnosticsCenterDto | null>(null);
  let loading = $state(true);
  let refreshing = $state(false);
  let repairBusy = $state(false);
  let repairConfirming = $state(false);
  let pathBusy = $state<string | null>(null);
  let error = $state("");
  let query = $state("");
  let filter = $state<ModFilter>("all");
  let expandedHash = $state<string | null>(null);
  let expandedVariable = $state<string | null>(null);
  let requestSeq = 0;

  const filterLabels: Record<ModFilter, string> = {
    all: "全部",
    attention: "需处理",
    enabled: "已启用",
    external: "外部源",
  };

  const pendingOperationLabels: Record<string, string> = {
    install: "安装",
    enable: "启用",
    disable: "禁用",
    refresh: "刷新",
  };

  const stateLabels: Record<ModDeploymentState, string> = {
    disabled: "已禁用",
    deployed: "已部署",
    missing: "缺少部署",
    mismatched: "目标不一致",
    unexpected: "意外部署",
    source_unavailable: "源离线",
    unsupported: "不支持的路径",
    not_configured: "未配置",
  };

  function needsAttention(mod: Pick<ModDiagnosticDto, "deployment_state" | "source_available">): boolean {
    return !mod.source_available || !["disabled", "deployed"].includes(mod.deployment_state);
  }

  function stateTone(state: ModDeploymentState): string {
    if (state === "deployed") return "lm-enabled";
    if (state === "disabled") return "";
    if (state === "source_unavailable" || state === "unsupported") return "lm-warning";
    return "lm-danger";
  }

  function checkIcon(state: DiagnosticCheckDto["state"]) {
    if (state === "pass") return IconCheckCircle;
    if (state === "warn" || state === "fail") return IconAlertTriangle;
    return IconInfo;
  }

  function checkLabel(state: DiagnosticCheckDto["state"]): string {
    if (state === "pass") return "正常";
    if (state === "warn") return "警告";
    if (state === "fail") return "失败";
    return "未知";
  }

  function checkTone(state: DiagnosticCheckDto["state"]): string {
    if (state === "pass") return "lm-enabled";
    if (state === "warn" || state === "fail") return "lm-warning";
    return "";
  }

  let filteredMods = $derived.by(() => {
    const rows = report?.mods ?? [];
    const normalized = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (filter === "attention" && !needsAttention(row)) return false;
      if (filter === "enabled" && !row.enabled) return false;
      if (filter === "external" && row.storage_kind !== "external") return false;
      if (!normalized) return true;
      return `${row.name} ${row.character}`.toLowerCase().includes(normalized);
    });
  });

  let attentionModCount = $derived((report?.mods ?? []).filter(needsAttention).length);
  let pendingOperationCount = $derived(report?.pending_operations.length ?? 0);
  let hasRepairWork = $derived(attentionModCount > 0 || pendingOperationCount > 0);
  let conflictCount = $derived((report?.hash_conflicts.length ?? 0) + (report?.variable_conflicts.length ?? 0));
  let environmentFailures = $derived(
    (report?.environment.checks ?? []).filter((check) => check.state === "fail").length,
  );
  let environmentWarnings = $derived(
    (report?.environment.checks ?? []).filter((check) => check.state === "warn").length,
  );
  let issueCount = $derived(environmentFailures + environmentWarnings + attentionModCount + pendingOperationCount);
  let healthy = $derived(issueCount === 0);

  async function refresh(showSpinner = true) {
    const seq = ++requestSeq;
    repairConfirming = false;
    if (showSpinner) refreshing = true;
    error = "";
    try {
      const next = await api.getDiagnosticsCenter();
      if (seq !== requestSeq) return;
      report = next;
    } catch (e) {
      if (seq === requestSeq) error = String(e);
    } finally {
      if (seq === requestSeq) {
        loading = false;
        refreshing = false;
      }
    }
  }

  function requestRepair() {
    if (!report || repairBusy || !report.deployment.configured) return;
    if (!hasRepairWork) {
      toast("当前没有需要修复的部署");
      return;
    }
    repairConfirming = true;
  }

  async function repairDeployment() {
    if (repairBusy) return;
    repairConfirming = false;
    repairBusy = true;
    try {
      const result = await api.repairDeployment();
      if (result.remaining_attention === 0 && result.pending_operations === 0) {
        toast(`部署对账完成：已处理 ${result.repaired_mods} 个 Mod`);
      } else {
        toastError(
          `已检查 ${result.attempted_mods} 个 Mod，修复 ${result.repaired_mods} 个；仍有 ${result.remaining_attention} 个需处理`,
        );
      }
      await refresh(false);
      onchanged();
    } catch (e) {
      toastError(`部署修复失败：${e}`);
    } finally {
      repairBusy = false;
    }
  }

  async function openSourceFolder(mod: ModDiagnosticDto) {
    if (!mod.source_available || pathBusy) return;
    pathBusy = `source:${mod.id}`;
    try {
      await api.openModFolder(mod.id);
    } catch (e) {
      toastError(`无法打开源目录：${e}`);
    } finally {
      pathBusy = null;
    }
  }

  async function openDeploymentRoot() {
    const path = report?.deployment.deployment_root;
    if (!path || pathBusy) return;
    pathBusy = "deployment";
    try {
      await api.openPathInExplorer(path);
    } catch (e) {
      toastError(`无法打开 Mods 目录：${e}`);
    } finally {
      pathBusy = null;
    }
  }

  function pendingOperationLabel(operation: string): string {
    return pendingOperationLabels[operation] ?? operation;
  }

  function toggleHash(hash: string) {
    expandedHash = expandedHash === hash ? null : hash;
  }

  function toggleVariable(variable: string) {
    expandedVariable = expandedVariable === variable ? null : variable;
  }

  onMount(() => {
    void refresh(false);
  });
</script>

<div class="flex flex-col flex-1 min-h-0">
  <PageHeading title="诊断中心" back={onback}>
    {#snippet actions()}
      <button
        type="button"
        class="lm-outline"
        onclick={() => refresh()}
        disabled={loading || refreshing}
        aria-busy={refreshing}
      >
        <IconRefresh size={15} class={refreshing ? "lm-spin" : ""} />
        <span>{refreshing ? "检查中…" : "重新检查"}</span>
      </button>
    {/snippet}
  </PageHeading>

  <div class="lm-scroll">
    <div class="lm-sheet lm-diagnostics">
      {#if loading}
        <p class="lm-diag-loading">正在收集诊断信息…</p>
      {:else if error}
        <div class="lm-diag-error" role="alert">
          <IconAlertCircle size={30} class="lm-danger" />
          <h2>诊断读取失败</h2>
          <p>{error}</p>
          <button type="button" class="lm-outline" onclick={() => refresh()}>再试一次</button>
        </div>
      {:else if report}
        <div class="lm-health" class:lm-warning={!healthy}>
          {#if healthy}
            <IconShieldCheck size={40} duotone={false} />
          {:else}
            <IconAlertTriangle size={40} duotone={false} />
          {/if}
          <div>
            <h2>{healthy ? "运行环境正常" : `${issueCount} 项需要关注`}</h2>
            <p>
              {report.deployment.total_mods} 个 Mod · {report.deployment.enabled_mods} 个已启用 · {report.deployment.healthy_mods}/{report.deployment.total_mods} 部署健康 · {conflictCount} 组冲突（仅诊断）
            </p>
          </div>
        </div>

        <h3>环境检查</h3>
        {#each report.environment.checks as check (check.id)}
          {@const CheckIcon = checkIcon(check.state)}
          <div class="lm-setting">
            <div>
              <b><CheckIcon size={16} />{check.label}</b>
              <p>{check.detail}</p>
              {#if check.remediation}
                <p>建议：{check.remediation}</p>
              {/if}
            </div>
            <div>
              <small class={checkTone(check.state)}>{checkLabel(check.state)}</small>
            </div>
          </div>
        {/each}

        <div class="lm-setting">
          <div>
            <b>部署环境</b>
            <p>
              部署策略：{report.deployment.strategy ?? "未配置"} · 文件系统：{report.deployment.filesystem ?? "未检测"}
            </p>
            <p class="lm-path">{report.deployment.deployment_root ?? "Mods 目录尚未配置"}</p>
          </div>
          <div>
            <small class={report.deployment.attention_mods ? "lm-warning" : "lm-enabled"}>
              {report.deployment.attention_mods ? `${report.deployment.attention_mods} 个需处理` : "正常"}
            </small>
          </div>
        </div>

        <div class="lm-setting">
          <div>
            <b>安全边界</b>
            <p>状态中心不会自动启用、禁用、安装、卸载或移动 Mod；Hash 与变量冲突只用于诊断，不会阻止操作。</p>
            <p>修复部署仍遵守游戏运行状态与同卷 Junction 限制；外部源离线时不触碰源文件。</p>
          </div>
          <div><small>只读</small></div>
        </div>

        <h3>部署状态</h3>
        <div class="lm-setting">
          <div>
            <b>Mod 部署</b>
            <p>
              {report.deployment.healthy_mods} / {report.deployment.total_mods} 健康 · {report.deployment.enabled_mods} 个已启用；诊断不会修改启停状态。
            </p>
          </div>
          <div class="lm-row-actions">
            {#if report.deployment.deployment_root}
              <button
                type="button"
                class="lm-outline"
                onclick={openDeploymentRoot}
                disabled={pathBusy !== null}
                title="打开 3Dmigoto Mods 目录"
              >
                <IconFolderOpen size={15} />
                <span>{pathBusy === "deployment" ? "打开中…" : "打开 Mods 目录"}</span>
              </button>
            {/if}
            <button
              type="button"
              class="lm-outline"
              onclick={requestRepair}
              disabled={!report.deployment.configured || repairBusy || !hasRepairWork}
              title={!report.deployment.configured
                ? "请先配置 3Dmigoto Mods 目录"
                : !hasRepairWork
                  ? "当前没有需要修复的部署"
                  : "按数据库 enabled 状态重新对账；未知路径不会被删除"}
            >
              <IconWrench size={15} />
              <span>{repairBusy ? "修复中…" : "修复部署"}</span>
            </button>
          </div>
        </div>

        {#if repairConfirming}
          <div class="lm-confirm" role="group" aria-label="修复部署确认">
            <IconAlertTriangle size={16} class="lm-warning" />
            <div>
              <b>确认执行部署对账？</b>
              <p>
                将检查 {attentionModCount} 个需要处理的 Mod{pendingOperationCount
                  ? `，并尝试完成 ${pendingOperationCount} 个未完成事务`
                  : ""}。操作以数据库 enabled 状态为准；未知目录、未知 Junction 和外部源文件不会被删除或接管。
              </p>
              <div class="lm-confirm-actions">
                <button type="button" class="lm-primary" onclick={repairDeployment} disabled={repairBusy}>
                  {repairBusy ? "修复中…" : "确认修复"}
                </button>
                <button
                  type="button"
                  class="lm-outline"
                  onclick={() => (repairConfirming = false)}
                  disabled={repairBusy}
                >取消</button>
              </div>
            </div>
          </div>
        {/if}

        <div class="lm-diag-tools">
          <label class="lm-diag-search">
            <IconSearch size={14} />
            <input
              class="lm-field"
              placeholder="搜索 Mod 或角色"
              aria-label="搜索 Mod 或角色"
              bind:value={query}
            />
          </label>
          <div class="lm-segment" role="group" aria-label="Mod 状态筛选">
            {#each Object.keys(filterLabels) as key}
              {@const option = key as ModFilter}
              <button
                type="button"
                aria-pressed={filter === option}
                onclick={() => (filter = option)}
              >{filterLabels[option]}</button>
            {/each}
          </div>
        </div>

        {#if filteredMods.length === 0}
          <p class="lm-note">没有匹配的 Mod</p>
        {:else}
          {#each filteredMods as mod (mod.id)}
            <div class="lm-setting">
              <div>
                <b>
                  {mod.name}
                  <small class="lm-badge">{mod.character}</small>
                </b>
                <p>{mod.storage_kind === "external" ? "外部" : "托管"} · {mod.detail}</p>
                {#if needsAttention(mod)}
                  <div class="lm-diag-advice">
                    <p class="lm-diag-advice-title">处理建议</p>
                    <p>{mod.remediation}</p>
                    {#if mod.source_path}
                      <p>
                        <span class="lm-sub">源路径：</span>
                        <code class="lm-code">{mod.source_path}</code>
                      </p>
                    {/if}
                    {#if mod.deployment_path}
                      <p>
                        <span class="lm-sub">部署入口：</span>
                        <code class="lm-code">{mod.deployment_path}</code>
                      </p>
                    {/if}
                    {#if mod.source_available || (report.deployment.deployment_root && ["mismatched", "unexpected", "unsupported"].includes(mod.deployment_state))}
                      <div class="lm-row-actions">
                        {#if mod.source_available}
                          <button
                            type="button"
                            class="lm-outline lm-diag-btn"
                            onclick={() => openSourceFolder(mod)}
                            disabled={pathBusy !== null}
                            aria-label={`打开 ${mod.name} 源目录`}
                          >
                            <IconFolderOpen size={14} />
                            <span>{pathBusy === `source:${mod.id}` ? "打开中…" : "打开源目录"}</span>
                          </button>
                        {/if}
                        {#if report.deployment.deployment_root && ["mismatched", "unexpected", "unsupported"].includes(mod.deployment_state)}
                          <button
                            type="button"
                            class="lm-outline lm-diag-btn"
                            onclick={openDeploymentRoot}
                            disabled={pathBusy !== null}
                            aria-label={`打开 Mods 目录（处理 ${mod.name}）`}
                          >
                            <IconFolderOpen size={14} />
                            <span>{pathBusy === "deployment" ? "打开中…" : "打开 Mods 目录"}</span>
                          </button>
                        {/if}
                      </div>
                    {/if}
                  </div>
                {/if}
              </div>
              <div class="lm-diag-mod-status">
                <small class={stateTone(mod.deployment_state)}>{stateLabels[mod.deployment_state]}</small>
                {#if !mod.source_available && mod.deployment_state !== "source_unavailable"}
                  <small class="lm-warning" title="源目录不可用，依赖源文件的操作不可执行">源离线</small>
                {/if}
              </div>
            </div>
          {/each}
        {/if}

        {#if report.pending_operations.length > 0}
          <h3><span>待恢复操作</span> <em class="lm-warning">{report.pending_operations.length}</em></h3>
          <p class="lm-diag-hint">
            这些事务尚未完成。重新检查或修复部署会按当前数据库状态尝试恢复；失败记录会保留。
          </p>
          {#each report.pending_operations as operation (operation.id)}
            <div class="lm-setting">
              <div>
                <b>{pendingOperationLabel(operation.operation)}</b>
                <p>{operation.target ? `${operation.target} · ` : ""}{operation.detail}</p>
                {#if operation.payload && operation.payload !== operation.target}
                  <code class="lm-code" title={operation.payload}>{operation.payload}</code>
                {/if}
              </div>
              <div><small>#{operation.id}</small></div>
            </div>
          {/each}
        {/if}

        <h3>Hash 冲突 <small>{report.hash_conflicts.length}</small></h3>
        {#if report.hash_conflicts.length === 0}
          <p class="lm-diag-ok"><IconCheckCircle size={15} /> 未发现冲突</p>
        {:else}
          {#each report.hash_conflicts as conflict (conflict.hash)}
            <div class="lm-conflict">
              <button
                type="button"
                class="lm-option lm-conflict-head"
                aria-expanded={expandedHash === conflict.hash}
                onclick={() => toggleHash(conflict.hash)}
              >
                <code class="lm-code">{conflict.hash}</code>
                <span class="lm-conflict-section">{conflict.section || "未命名区段"}</span>
                <IconChevronDown
                  size={15}
                  class={expandedHash === conflict.hash ? "lm-chevron-open" : ""}
                />
              </button>
              {#if expandedHash === conflict.hash}
                <div class="lm-conflict-body">
                  {#each conflict.conflicting_mods as mod}
                    <div>{mod.character} / {mod.name}</div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        {/if}

        <h3>变量冲突 <small>{report.variable_conflicts.length}</small></h3>
        {#if report.variable_conflicts.length === 0}
          <p class="lm-diag-ok"><IconCheckCircle size={15} /> 未发现冲突</p>
        {:else}
          {#each report.variable_conflicts as conflict (conflict.variable)}
            <div class="lm-conflict">
              <button
                type="button"
                class="lm-option lm-conflict-head"
                aria-expanded={expandedVariable === conflict.variable}
                onclick={() => toggleVariable(conflict.variable)}
              >
                <code class="lm-code">{conflict.variable}</code>
                <span class="lm-conflict-section">{conflict.conflicting_mods.length} 个 Mod</span>
                <IconChevronDown
                  size={15}
                  class={expandedVariable === conflict.variable ? "lm-chevron-open" : ""}
                />
              </button>
              {#if expandedVariable === conflict.variable}
                <div class="lm-conflict-body">
                  {#each conflict.conflicting_mods as mod}
                    <div>{mod.character} / {mod.name}</div>
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      {/if}
    </div>
  </div>
</div>

<style>
  :global(.lm-spin) {
    animation: lm-diag-spin 0.9s linear infinite;
  }
  @keyframes lm-diag-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .lm-diag-loading {
    padding: 60px 0;
    text-align: center;
    font-size: 13px;
    color: var(--lm-sub);
  }
  .lm-diag-error {
    max-width: 420px;
    margin: 40px auto 0;
    padding: 24px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    background: var(--lm-panel);
    border: 1px solid var(--lm-line);
    border-radius: 12px;
  }
  .lm-diag-error h2 {
    font-size: 15px;
  }
  .lm-diag-error p {
    overflow-wrap: anywhere;
    font-size: 12px;
  }
  .lm-diag-error button {
    margin-top: 8px;
  }
  .lm-row-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .lm-path {
    font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace;
    font-size: 12px;
    overflow-wrap: anywhere;
    color: var(--lm-text);
  }
  .lm-sub {
    color: var(--lm-sub);
  }
  .lm-code {
    font-family: ui-monospace, "Cascadia Mono", "Segoe UI Mono", Consolas, monospace;
    font-size: 11px;
    overflow-wrap: anywhere;
    user-select: text;
  }
  .lm-diag-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin: 12px 0 4px;
  }
  .lm-diag-search {
    position: relative;
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 180px;
    max-width: 260px;
  }
  .lm-diag-search > :global(svg) {
    position: absolute;
    left: 10px;
    color: var(--lm-sub);
    pointer-events: none;
  }
  .lm-diag-search .lm-field {
    height: 32px;
    padding-left: 32px;
    background: var(--lm-panel);
    font-size: 12px;
  }
  .lm-diag-advice {
    margin-top: 8px;
    padding: 9px 11px;
    border: 1px solid var(--lm-line);
    border-radius: 8px;
    background: var(--lm-panel);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .lm-diag-advice-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--lm-sub);
  }
  .lm-diag-advice p {
    font-size: 12px;
    line-height: 1.6;
  }
  .lm-diag-btn {
    height: 28px;
    padding: 0 9px;
    font-size: 12px;
  }
  .lm-diag-mod-status {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    flex: none;
  }
  .lm-diag-mod-status small {
    font-size: 12px;
    font-weight: 500;
  }
  .lm-diag-hint {
    margin: 0 0 8px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-diag-ok {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 10px 0 16px;
    border-bottom: 1px solid var(--lm-line);
    font-size: 12px;
    color: var(--lm-accent);
  }
  .lm-confirm {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin: 0 0 14px;
    padding: 12px;
    border: 1px solid color-mix(in srgb, var(--lm-warn) 32%, transparent);
    border-radius: 10px;
    background: color-mix(in srgb, var(--lm-warn) 10%, transparent);
  }
  .lm-confirm b {
    display: block;
    font-size: 13px;
    color: var(--lm-ink);
  }
  .lm-confirm p {
    margin-top: 4px;
    font-size: 12px;
    line-height: 1.6;
    color: var(--lm-text);
  }
  .lm-confirm-actions {
    display: flex;
    gap: 7px;
    margin-top: 9px;
  }
  .lm-confirm-actions .lm-primary,
  .lm-confirm-actions .lm-outline {
    height: 29px;
    padding: 0 11px;
    font-size: 12px;
  }
  .lm-conflict {
    border-bottom: 1px solid var(--lm-line);
  }
  .lm-conflict-head {
    width: 100%;
    min-height: 44px;
    padding: 8px 4px;
  }
  .lm-conflict-section {
    flex: 1;
    margin-left: 10px;
    font-size: 12px;
    color: var(--lm-sub);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-conflict-head > :global(svg) {
    color: var(--lm-sub);
    transition: transform 0.15s;
    flex: none;
  }
  .lm-conflict-head :global(.lm-chevron-open) {
    transform: rotate(180deg);
  }
  .lm-conflict-body {
    padding: 0 4px 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-note {
    margin: 0;
    padding: 12px 0 18px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-health.lm-warning {
    color: var(--lm-warn);
  }
</style>
