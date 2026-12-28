<script lang="ts">
  import { onMount } from "svelte";
  import {
    api,
    type DiagnosticsCenterDto,
    type DiagnosticCheckDto,
    type ModDeploymentState,
    type ModDiagnosticDto,
    type RepairDeploymentResultDto,
  } from "$lib/api";
  import { toastError } from "$lib/toast.svelte";
  import Dialog from "$lib/components/Dialog.svelte";
  import PageHeading from "$lib/components/PageHeading.svelte";
  import {
    IconAlertCircle,
    IconAlertTriangle,
    IconCheckCircle,
    IconChevronDown,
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
    onconfigure,
    initialSection,
    gameName = "",
    gameRunning = false,
  }: {
    onback: () => void;
    onchanged: () => void;
    onconfigure?: (target: "game" | "storage" | "runtime" | "components") => void;
    initialSection?: Section;
    gameName?: string;
    gameRunning?: boolean;
  } = $props();

  type ModFilter = "all" | "attention" | "enabled" | "external";
  type Section = "environment" | "deployment" | "conflicts";

  let report = $state<DiagnosticsCenterDto | null>(null);
  let loading = $state(true);
  let refreshing = $state(false);
  let repairBusy = $state(false);
  let repairConfirming = $state(false);
  let repairResult = $state<RepairDeploymentResultDto | null>(null);
  let repairError = $state("");
  let pathBusy = $state<string | null>(null);
  let error = $state("");
  let query = $state("");
  let filter = $state<ModFilter>("all");
  let selectedSection = $state<Section | null>(null);
  let requestSeq = 0;
  let disposed = false;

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

  const sections: { id: Section; label: string }[] = [
    { id: "environment", label: "运行环境" },
    { id: "deployment", label: "Mod 部署" },
    { id: "conflicts", label: "冲突检查" },
  ];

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
    if (state === "fail") return "lm-danger";
    if (state === "warn") return "lm-warning";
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
    }).sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)));
  });

  let attentionModCount = $derived((report?.mods ?? []).filter(needsAttention).length);
  let pendingOperationCount = $derived(report?.pending_operations.length ?? 0);
  let hasRepairWork = $derived(attentionModCount > 0 || pendingOperationCount > 0);
  let conflictCount = $derived((report?.hash_conflicts.length ?? 0) + (report?.variable_conflicts.length ?? 0));
  const checks = $derived(report?.environment.checks ?? []);
  const environmentIssues = $derived(checks.filter((check) => check.state === "warn" || check.state === "fail"));
  const passedChecks = $derived(checks.filter((check) => check.state === "pass"));
  const unknownChecks = $derived(checks.filter((check) => check.state === "unknown"));
  const unknownCount = $derived(unknownChecks.length);
  const incomplete = $derived(unknownCount > 0 || checks.length === 0);
  const gamePathMissing = $derived(report?.environment.game_configured === false);
  const environmentCount = $derived(environmentIssues.length + Number(gamePathMissing));
  const deploymentCount = $derived(attentionModCount + pendingOperationCount);
  const issueCount = $derived(environmentCount + deploymentCount);
  const sectionCounts = $derived({ environment: environmentCount, deployment: deploymentCount, conflicts: conflictCount });
  const section = $derived(selectedSection ?? initialSection ?? (
    gamePathMissing || environmentIssues.some((check) => check.state === "fail") ? "environment"
      : hasRepairWork ? "deployment"
      : environmentCount > 0 || conflictCount === 0 ? "environment" : "conflicts"
  ));
  const repairBlock = $derived(gameRunning ? "游戏运行中，退出游戏后可修复部署。"
    : error ? "请重新检查后再修复部署。"
    : !report?.deployment.configured ? "请先配置 3Dmigoto Mods 目录。"
    : !hasRepairWork ? "当前没有需要修复的部署。" : "");

  async function refresh(showSpinner = true) {
    const seq = ++requestSeq;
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
    if (repairBlock || refreshing || repairBusy) return;
    selectedSection = "deployment";
    repairConfirming = true;
  }

  async function repairDeployment() {
    if (repairBlock || refreshing || repairBusy) return;
    repairBusy = true;
    repairResult = null;
    repairError = "";
    try {
      repairResult = await api.repairDeployment();
      if (!disposed) {
        await refresh(false);
        if (repairResult.remaining_attention > 0) filter = "attention";
      }
      onchanged();
    } catch (e) {
      repairError = String(e);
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

  function configurationTarget(id: string): "storage" | "runtime" | "components" | null {
    if (id === "library") return "storage";
    if (id === "mods_dir") return "runtime";
    if (["gimi_core", "srmi_core", "xxmi_core"].includes(id)) return "components";
    return null;
  }

  onMount(() => {
    void refresh(false);
    return () => {
      disposed = true;
      requestSeq += 1;
    };
  });

  $effect(() => {
    if (gameRunning) repairConfirming = false;
  });
</script>

{#snippet checkRow(check: DiagnosticCheckDto)}
  {@const CheckIcon = checkIcon(check.state)}
  {@const target = configurationTarget(check.id)}
  <div class="diag-row">
    <div class="diag-check">
      <CheckIcon size={16} class={checkTone(check.state)} />
      <div>
        <strong>{check.label}</strong>
        <p>{check.detail}</p>
        {#if check.remediation}<p class="diag-guide">{check.remediation}</p>{/if}
      </div>
    </div>
    <div class="diag-actions">
      <small class={checkTone(check.state)}>{checkLabel(check.state)}</small>
      {#if target && onconfigure && (check.state === "warn" || check.state === "fail")}
        <button type="button" class="lm-plain" onclick={() => onconfigure?.(target)}>
          {target === "storage" ? "打开存储设置" : target === "runtime" ? "查看运行入口" : "打开运行组件"}
        </button>
      {/if}
    </div>
  </div>
{/snippet}

{#snippet conflictEntry(identifier: string, context: string, mods: { id: number; name: string; character: string }[])}
  <details class="diag-conflict">
    <summary>
      <code>{identifier}</code>
      <span>{context}</span>
      <IconChevronDown size={14} />
    </summary>
    <ul>
      {#each mods as mod (mod.id)}
        <li>{mod.character} / {mod.name}</li>
      {/each}
    </ul>
  </details>
{/snippet}

<div class="flex flex-col flex-1 min-h-0">
  <PageHeading title="诊断中心" back={onback}>
    {#snippet meta()}{gameName}{/snippet}
    {#snippet actions()}
      <button
        type="button"
        class="lm-outline"
        onclick={() => refresh()}
        disabled={loading || refreshing || repairBusy}
        aria-busy={refreshing}
      >
        <IconRefresh size={15} class={refreshing ? "diag-spin" : ""} />
        <span>{refreshing ? "检查中…" : "重新检查"}</span>
      </button>
    {/snippet}
  </PageHeading>

  <div class="lm-scroll">
    <div class="diag-shell" aria-busy={loading || refreshing}>
      {#if loading}
        <div class="diag-empty" role="status">
          <IconRefresh size={23} class="diag-spin" />
          <h2>正在收集诊断信息…</h2>
        </div>
      {:else if !report}
        <div class="diag-empty" role="alert">
          <IconAlertCircle size={26} class="lm-danger" />
          <h2>诊断读取失败</h2>
          <p>{error}</p>
          <button type="button" class="lm-outline" disabled={refreshing} onclick={() => refresh()}>再试一次</button>
        </div>
      {:else}
        {#if error}
          <div class="diag-notice diag-notice-warn" role="alert">
            <IconAlertTriangle size={17} />
            <div><strong>重新检查失败，当前显示上次结果</strong><p>{error}</p></div>
          </div>
        {/if}

        <section class="diag-overview" class:diag-attention={issueCount > 0} class:diag-unknown={!issueCount && incomplete}>
          <div class="diag-overview-symbol">
            {#if issueCount > 0}<IconAlertTriangle size={24} duotone={false} />
            {:else if incomplete}<IconInfo size={24} duotone={false} />
            {:else}<IconShieldCheck size={24} duotone={false} />{/if}
          </div>
          <div class="diag-overview-copy">
            <h2>{issueCount ? issueCount + " 项需要关注" : incomplete ? "运行检查未完成" : "运行检查通过"}</h2>
            <p>
              {#if gamePathMissing}尚未配置游戏主程序。
              {:else if issueCount}运行环境 {environmentCount} 项 · Mod 部署 {deploymentCount} 项
              {:else if unknownCount}{unknownCount} 项检查未获得结果。
              {:else if !checks.length}未收到环境检查结果，请重新检查。
              {:else}未发现运行环境或部署问题。{/if}
              {#if conflictCount > 0}<span class="diag-conflict-hint">{conflictCount} 组冲突仅供诊断</span>{/if}
            </p>
          </div>
          {#if gamePathMissing && onconfigure}
            <button type="button" class="lm-primary" onclick={() => onconfigure?.("game")}>配置游戏路径</button>
          {/if}
        </section>

        {#if gameRunning}
          <div class="diag-notice" role="status"><IconInfo size={17} /><p>游戏运行中，可以检查状态。退出游戏后可修复部署。</p></div>
        {/if}

        <nav class="diag-sections" aria-label="诊断分类">
          {#each sections as item (item.id)}
            <button
              type="button"
              aria-label={item.label}
              aria-pressed={section === item.id}
              onclick={() => (selectedSection = item.id)}
            >
              {item.label}
              {#if sectionCounts[item.id] > 0}<small aria-hidden="true">{sectionCounts[item.id]}</small>{/if}
            </button>
          {/each}
        </nav>

        {#if section === "environment"}
          <section class="diag-panel" aria-labelledby="diagnostics-environment">
            <header class="diag-panel-head"><h3 id="diagnostics-environment">运行环境</h3></header>
            {#if gamePathMissing}
              <div class="diag-row">
                <div class="diag-check">
                  <IconAlertTriangle size={16} class="lm-warning" />
                  <div><strong>游戏主程序</strong><p>选择当前游戏的可执行文件后即可重新检查。</p></div>
                </div>
                <small class="lm-warning">未配置</small>
              </div>
            {/if}
            {#each environmentIssues as check (check.id)}
              {@render checkRow(check)}
            {/each}
            {#each unknownChecks as check (check.id)}
              {@render checkRow(check)}
            {/each}
            {#if !gamePathMissing && checks.length === 0}
              <p class="diag-note">暂无环境检查记录。</p>
            {/if}
            {#if passedChecks.length > 0}
              <details class="diag-details" open={environmentCount === 0 && unknownCount === 0}>
                <summary>
                  已通过检查
                  <small>{passedChecks.length} 项正常</small>
                  <IconChevronDown size={14} />
                </summary>
                {#each passedChecks as check (check.id)}
                  {@render checkRow(check)}
                {/each}
              </details>
            {/if}
          </section>
        {:else if section === "deployment"}
          <section class="diag-panel" aria-labelledby="diagnostics-deployment">
            <header class="diag-panel-head">
              <div>
                <h3 id="diagnostics-deployment">部署状态</h3>
                <p>{report.deployment.enabled_mods} 个已启用 · {report.deployment.healthy_mods} / {report.deployment.total_mods} 状态正常</p>
              </div>
              <div class="diag-actions">
                {#if report.deployment.deployment_root}
                  <button type="button" class="lm-outline" onclick={openDeploymentRoot} disabled={pathBusy !== null}>
                    <IconFolderOpen size={15} />
                    <span>{pathBusy === "deployment" ? "打开中…" : "打开 Mods 目录"}</span>
                  </button>
                {/if}
                {#if hasRepairWork || repairBusy}
                  <button
                    type="button"
                    class="lm-primary"
                    onclick={requestRepair}
                    disabled={Boolean(repairBlock) || refreshing || repairBusy}
                    aria-describedby={repairBlock ? "diagnostics-repair-block" : undefined}
                  >
                    <IconWrench size={15} />
                    <span>{repairBusy ? "修复中…" : "修复部署"}</span>
                  </button>
                {/if}
              </div>
            </header>
            {#if repairBlock && (hasRepairWork || !report.deployment.configured)}
              <p class="diag-note" id="diagnostics-repair-block">{repairBlock}</p>
            {/if}
            {#if !report.deployment.configured && onconfigure}
              <button type="button" class="lm-outline" onclick={() => onconfigure?.("runtime")}>查看运行入口</button>
            {/if}
            {#if repairError}
              <div class="diag-notice diag-notice-warn" role="alert">
                <IconAlertCircle size={17} />
                <div><strong>部署修复失败</strong><p>{repairError}</p></div>
              </div>
            {:else if repairResult}
              {@const remaining = repairResult.remaining_attention > 0 || repairResult.pending_operations > 0}
              <div class="diag-notice" class:diag-notice-warn={remaining} role="status">
                {#if remaining}<IconAlertTriangle size={17} />{:else}<IconCheckCircle size={17} class="lm-enabled" />{/if}
                <div>
                  <strong>{remaining ? "仍有部署问题需要处理" : "部署对账完成"}</strong>
                  <p>已检查 {repairResult.attempted_mods} 个 Mod · 修复 {repairResult.repaired_mods} 个{remaining
                    ? " · " + repairResult.remaining_attention + " 个 Mod 待处理 · " + repairResult.pending_operations + " 项待恢复操作" : ""}</p>
                  {#if remaining}<p>可在下方查看具体 Mod 或待恢复操作。</p>{/if}
                </div>
              </div>
            {/if}

            {#if report.pending_operations.length > 0}
              <details class="diag-details">
                <summary>待恢复操作 <small class="lm-warning">{report.pending_operations.length} 项</small><IconChevronDown size={14} /></summary>
                {#each report.pending_operations as operation (operation.id)}
                  <div class="diag-row">
                    <div>
                      <strong>{pendingOperationLabel(operation.operation)}</strong>
                      <p>{operation.target ? operation.target + " · " : ""}{operation.detail}</p>
                      {#if operation.payload && operation.payload !== operation.target}<code>{operation.payload}</code>{/if}
                    </div>
                    <small>#{operation.id}</small>
                  </div>
                {/each}
              </details>
            {/if}

            <div class="diag-tools">
              <div class="lm-segment" role="group" aria-label="Mod 状态筛选">
                {#each Object.entries(filterLabels) as [key, label] (key)}
                  {@const option = key as ModFilter}
                  <button type="button" aria-pressed={filter === option} onclick={() => (filter = option)}>{label}</button>
                {/each}
              </div>
              <label class="diag-search">
                <IconSearch size={15} />
                <input class="lm-field" placeholder="搜索 Mod 或角色" aria-label="搜索 Mod 或角色" bind:value={query} />
              </label>
            </div>

            {#if filteredMods.length === 0}
              <p class="diag-note">{report.mods.length === 0 ? "当前 Mod 库为空。" : "没有匹配的 Mod"}</p>
            {:else}
              {#each filteredMods as mod (mod.id)}
                <article class="diag-mod">
                  <div class="diag-row">
                    <div>
                      <strong>{mod.name}</strong>
                      <p>{mod.character} · {mod.storage_kind === "external" ? "外部来源" : "托管"}</p>
                      <p>{mod.detail}</p>
                    </div>
                    <div class="diag-badges">
                      <small class={stateTone(mod.deployment_state)}>{stateLabels[mod.deployment_state]}</small>
                      {#if !mod.source_available && mod.deployment_state !== "source_unavailable"}
                        <small class="lm-warning">源离线</small>
                      {/if}
                    </div>
                  </div>
                  {#if needsAttention(mod)}
                    <div class="diag-remedy">
                      <p>{mod.remediation}</p>
                      {#if mod.source_path}<p>来源 <code>{mod.source_path}</code></p>{/if}
                      {#if mod.deployment_path}<p>部署入口 <code>{mod.deployment_path}</code></p>{/if}
                      <div class="diag-actions">
                        {#if mod.source_available}
                          <button
                            type="button"
                            class="lm-plain"
                            onclick={() => openSourceFolder(mod)}
                            disabled={pathBusy !== null}
                            aria-label={"打开 " + mod.name + " 源目录"}
                          ><IconFolderOpen size={14} />{pathBusy === "source:" + mod.id ? "打开中…" : "打开源目录"}</button>
                        {/if}
                        {#if report.deployment.deployment_root && ["mismatched", "unexpected", "unsupported"].includes(mod.deployment_state)}
                          <button
                            type="button"
                            class="lm-plain"
                            onclick={openDeploymentRoot}
                            disabled={pathBusy !== null}
                            aria-label={"打开 Mods 目录（处理 " + mod.name + "）"}
                          ><IconFolderOpen size={14} />打开 Mods 目录</button>
                        {/if}
                      </div>
                    </div>
                  {/if}
                </article>
              {/each}
            {/if}

            <details class="diag-details diag-location">
              <summary>部署位置与文件系统<IconChevronDown size={14} /></summary>
              <p>{report.deployment.strategy ?? "未配置部署"} · {report.deployment.filesystem ?? "未检测文件系统"}</p>
              <p><code>{report.deployment.deployment_root ?? "尚未配置 Mods 目录"}</code></p>
            </details>
          </section>
        {:else}
          <section class="diag-panel" aria-labelledby="diagnostics-conflicts">
            <header class="diag-panel-head">
              <div>
                <h3 id="diagnostics-conflicts">资源冲突</h3>
                <p>检查同时启用的 Mod。结果仅供排查，应用仍按原设置运行。</p>
              </div>
            </header>
            <div class="diag-conflict-group">
              <h4>Hash 冲突 <small>{report.hash_conflicts.length} 组</small></h4>
              {#each report.hash_conflicts as conflict (conflict.hash)}
                {@render conflictEntry(conflict.hash, conflict.section || "未命名区段", conflict.conflicting_mods)}
              {:else}
                <p class="diag-note">未发现 Hash 冲突。</p>
              {/each}
            </div>
            <div class="diag-conflict-group">
              <h4>变量冲突 <small>{report.variable_conflicts.length} 组</small></h4>
              {#each report.variable_conflicts as conflict (conflict.variable)}
                {@render conflictEntry(conflict.variable, conflict.conflicting_mods.length + " 个 Mod", conflict.conflicting_mods)}
              {:else}
                <p class="diag-note">未发现变量冲突。</p>
              {/each}
            </div>
          </section>
        {/if}
      {/if}
    </div>
  </div>
</div>

<Dialog bind:open={repairConfirming} title="确认执行部署对账？" confirmLabel="确认修复" onconfirm={repairDeployment}>
  <p class="diag-confirm-copy">
    将按当前数据库的启用状态核对部署。
    {attentionModCount} 个 Mod 需要处理{pendingOperationCount ? "，另有 " + pendingOperationCount + " 项待恢复操作" : ""}。
    未知目录、未知 Junction 和外部源文件会保留。
  </p>
</Dialog>

<style>
  .diag-shell {
    container-type: inline-size;
    max-width: 1050px;
    margin: 0 auto;
    padding: 10px var(--lm-edge) 44px;
  }
  .diag-overview {
    --tone: var(--lm-accent);
    position: relative;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: 20px;
    padding: 24px 28px;
    border: 1px solid color-mix(in srgb, var(--tone) 20%, transparent);
    border-radius: 16px;
    background: linear-gradient(110deg, color-mix(in srgb, var(--tone) 11%, var(--lm-panel)), var(--lm-panel));
    box-shadow: var(--lm-card-shadow);
  }
  .diag-attention { --tone: var(--lm-warn); }
  .diag-unknown { --tone: var(--lm-info); }
  .diag-overview:not(.diag-attention, .diag-unknown)::before {
    content: "";
    position: absolute;
    inset: 0 -4% 0 48%;
    background: url("../assets/brand/tideline.svg") right center / auto 98% no-repeat;
    mask-image: linear-gradient(to right, transparent, black 70%);
    opacity: .64;
    pointer-events: none;
  }
  .diag-overview-symbol {
    display: grid;
    flex: none;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--tone) 15%, var(--lm-panel));
    color: var(--tone);
    box-shadow: 0 0 0 6px color-mix(in srgb, var(--tone) 8%, transparent);
    border: 1px solid color-mix(in srgb, var(--tone) 32%, transparent);
  }
  .diag-overview-symbol :global(svg) { width: 26px; height: 26px; }
  .diag-overview-copy { flex: 1; min-width: 0; position: relative; }
  .diag-overview h2 { margin-bottom: 3px; font-size: 18px; font-weight: 650; }
  .diag-conflict-hint { display: inline-block; margin-inline-start: 9px; color: var(--lm-sub); }
  .diag-sections {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-block: 17px 20px;
    border-bottom: 1px solid var(--lm-line);
    background: var(--lm-canvas);
  }
  .diag-sections button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding-inline: 15px;
    min-height: 42px;
    color: var(--lm-sub);
    border-radius: 7px 7px 0 0;
    border-bottom: 2px solid transparent;
    font-size: 13px;
  }
  .diag-sections button[aria-pressed="true"] {
    border-bottom-color: var(--lm-accent);
    color: var(--lm-accent);
    font-weight: 600;
  }
  .diag-sections button:hover { background: var(--lm-hover); }
  .diag-sections small {
    background: var(--lm-control);
    color: var(--lm-text);
    border-radius: 10px;
    padding-inline: 5px;
    min-width: 17px;
    font-size: 11px;
  }
  .diag-panel-head, .diag-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 9px 16px;
  }
  .diag-panel-head { padding-bottom: 12px; border-bottom: 1px solid var(--lm-line); }
  .diag-panel h3 { font-size: 16px; font-weight: 630; }
  .diag-panel-head p, .diag-row p { margin-top: 3px; }
  .diag-row { padding-block: 12px; border-bottom: 1px solid var(--lm-line); }
  .diag-row > div { min-width: 0; }
  .diag-row .diag-check { flex: 1; }
  .diag-check > div { min-width: 0; }
  .diag-row strong { font-size: 13px; font-weight: 625; }
  .diag-row :is(p, code), .diag-notice p { overflow-wrap: anywhere; }
  .diag-check { display: flex; gap: 9px; align-items: start; }
  .diag-check > :global(svg) { flex: none; margin-top: 3px; }
  .diag-check .diag-guide { color: var(--lm-text); }
  .diag-actions, .diag-badges {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 5px 8px;
  }
  .diag-actions > button { flex: none; }
  .diag-actions > small, .diag-badges > small { white-space: nowrap; }
  .diag-notice {
    display: flex;
    align-items: start;
    gap: 9px;
    padding: 11px 13px;
    margin-top: 10px;
    border-radius: 8px;
    background: var(--lm-panel);
  }
  .diag-notice > :global(svg) { flex: none; margin-top: 1px; }
  .diag-notice-warn {
    background: color-mix(in srgb, var(--lm-warn) 10%, var(--lm-canvas));
    color: var(--lm-warn);
  }
  .diag-notice[role="alert"]:first-child { margin-bottom: 12px; }
  .diag-details { border-bottom: 1px solid var(--lm-line); }
  .diag-details[open] { border: 0; }
  .diag-details summary:hover { color: var(--lm-accent); }
  .diag-details .diag-row { padding-inline: 14px; background: var(--lm-panel); }
  .diag-details .diag-row:first-of-type { border-radius: 12px 12px 0 0; }
  .diag-details .diag-row:last-child { border-bottom: 0; border-radius: 0 0 12px 12px; }
  .diag-details .diag-row:only-of-type { border-radius: 12px; }
  .diag-details summary, .diag-conflict summary {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 39px;
    padding: 6px 3px;
    cursor: pointer;
    font-size: 13px;
  }
  summary::-webkit-details-marker { display: none; }
  .diag-details summary > :global(svg), .diag-conflict summary > :global(svg) { margin-left: auto; flex: none; color: var(--lm-sub); }
  details[open] > summary > :global(svg) { transform: rotate(180deg); }
  .diag-location { margin-top: 13px; }
  .diag-location p { margin: 3px 0 8px; }
  .diag-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-block: 13px 6px;
  }
  .diag-search { display: flex; flex: 1 1 180px; max-width: 235px; position: relative; align-items: center; }
  .diag-search > :global(svg) { position: absolute; left: 10px; color: var(--lm-sub); pointer-events: none; }
  .diag-search .lm-field { height: 34px; padding-left: 32px; font-size: 12px; }
  .diag-mod { border-bottom: 1px solid var(--lm-line); }
  .diag-mod .diag-row { border: 0; align-items: start; }
  .diag-remedy {
    margin-bottom: 11px;
    padding: 9px 11px;
    border-left: 2px solid color-mix(in srgb, var(--lm-warn) 60%, transparent);
    background: var(--lm-panel);
  }
  .diag-remedy p { font-size: 12px; }
  .diag-remedy .diag-actions { justify-content: flex-start; }
  .diag-remedy .diag-actions button { height: 29px; padding-inline: 7px; }
  .diag-note { padding-block: 10px; font-size: 12px; }
  .diag-conflict-group { padding: 12px 0 4px; border-bottom: 1px solid var(--lm-line); }
  .diag-conflict-group h4 { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
  .diag-conflict { margin-top: 4px; }
  .diag-conflict summary span { color: var(--lm-sub); min-width: 0; overflow-wrap: anywhere; }
  .diag-conflict ul { margin: 0 0 8px; padding-left: 20px; font-size: 12px; color: var(--lm-sub); }
  .diag-shell code { color: var(--lm-text); font: 12px/1.55 Consolas, ui-monospace, monospace; overflow-wrap: anywhere; user-select: text; }
  .diag-empty { display: flex; align-items: center; flex-direction: column; gap: 9px; padding: 35px 14px; text-align: center; overflow-wrap: anywhere; }
  .diag-empty h2 { font-size: 16px; }
  .diag-confirm-copy { line-height: 1.65; }
  :global(.diag-spin) { animation: diag-spin .9s linear infinite; }
  @keyframes diag-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { :global(.diag-spin) { animation: none; } }
  @container (max-width: 530px) {
    .diag-overview { flex-wrap: wrap; padding: 13px; }
    .diag-overview .lm-primary { margin-inline-start: 56px; }
    .diag-panel-head, .diag-row { flex-wrap: wrap; }
    .diag-row .diag-badges { justify-content: flex-start; }
    .diag-actions { justify-content: flex-start; }
    .diag-conflict-hint { margin-inline-start: 0; display: block; }
  }
</style>
