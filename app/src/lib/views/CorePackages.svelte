<script lang="ts">
  import { onMount } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import { api, isTauri, type CoreInstallProgressDto, type CorePackage, type CorePackageStatusDto, type MigotoReleaseInfoDto } from "$lib/api";
  import Dialog from "$lib/components/Dialog.svelte";
  import { IconRefresh } from "$lib/components/icons";

  let {
    game, core, statuses, statusError, gameRunning, busy = $bindable(false), onrefresh, oninstalled,
  }: {
    game: string;
    core: CorePackage;
    statuses: CorePackageStatusDto[] | null;
    statusError: string;
    gameRunning: boolean;
    busy?: boolean;
    onrefresh: () => Promise<void>;
    oninstalled: () => void;
  } = $props();

  type Check = { state: "checking" } | { state: "ok"; release: MigotoReleaseInfoDto } | { state: "error"; message: string };
  type Choice = { package: CorePackage; tag: string; action: "安装" | "重新安装" | "更新"; local: string | null };
  let checks = $state<Partial<Record<CorePackage, Check>>>({});
  let messages = $state<Partial<Record<CorePackage, { text: string; failed: boolean }>>>({});
  let prompt = $state<Choice | null>(null);
  let confirmOpen = $state(false);
  let installing = $state<CorePackage | null>(null);
  let requestId = "";
  let progress = $state<CoreInstallProgressDto["progress"] | null>(null);
  let disposed = false;
  const packages = $derived([core, "XXMI"] as const);
  const checking = $derived(packages.some((pkg) => checks[pkg]?.state === "checking"));
  const checkFailed = $derived(packages.some((pkg) => checks[pkg]?.state === "error"));

  function compareVersions(installed: string | null, remote: string) {
    const normalize = (value: string) => value.trim().replace(/^v/i, "");
    if (!installed) return null;
    const local = normalize(installed);
    const latest = normalize(remote);
    if (local === latest) return 0;
    if (![local, latest].every((value) => /^\d+(?:\.\d+)+$/.test(value))) return null;
    const a = local.split(".").map(Number);
    const b = latest.split(".").map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const difference = (a[i] ?? 0) - (b[i] ?? 0);
      if (difference) return Math.sign(difference);
    }
    return 0;
  }

  async function checkOne(pkg: CorePackage) {
    checks[pkg] = { state: "checking" };
    try {
      const release = await (pkg === "XXMI" ? api.checkXxmiUpdate() : api.checkMigotoUpdate());
      if (release.package !== pkg || !release.tag_name?.trim()) throw new Error("发布信息不包含目标组件的版本。");
      if (!disposed) checks[pkg] = { state: "ok", release };
      return release;
    } catch (error) {
      if (!disposed) checks[pkg] = { state: "error", message: String(error) };
      return null;
    }
  }

  function checkAll() {
    if (!checking && !busy) void Promise.all(packages.map(checkOne));
  }

  async function requestInstall(status: CorePackageStatusDto) {
    if (disposed || busy || gameRunning || checking || statusError) return;
    const pkg = status.package;
    const current = checks[pkg];
    const release = current?.state === "ok" ? current.release : await checkOne(pkg);
    if (!release || disposed || gameRunning || busy) return;
    const difference = compareVersions(status.installed_version, release.tag_name);
    if (status.ready && difference !== null && difference >= 0) return;
    prompt = {
      package: pkg,
      tag: release.tag_name,
      action: status.ready && difference === -1 ? "更新" : status.ready || status.installed_version ? "重新安装" : "安装",
      local: status.installed_version,
    };
    confirmOpen = true;
  }

  async function install() {
    const target = prompt;
    if (!target || disposed || busy || gameRunning || statusError) return;
    busy = true;
    installing = target.package;
    requestId = crypto.randomUUID();
    progress = null;
    delete messages[target.package];
    try {
      await api.installCorePackage({ game, package: target.package, tag: target.tag, requestId });
      messages[target.package] = { text: `已安装 ${target.tag}，签名校验通过。`, failed: false };
      oninstalled();
    } catch (error) {
      const message = String(error);
      messages[target.package] = { text: message, failed: true };
      if (message.includes("官方版本已变化")) checks[target.package] = { state: "error", message };
    } finally {
      if (!disposed) await onrefresh();
      busy = false;
      installing = null;
      progress = null;
      requestId = "";
    }
  }

  onMount(() => {
    let unlisten: (() => void) | undefined;
    if (isTauri()) {
      void listen<CoreInstallProgressDto>("core-install-progress", ({ payload }) => {
        if (installing && payload.request_id === requestId) progress = payload.progress;
      }).then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      }).catch(() => {});
    }
    return () => { disposed = true; unlisten?.(); };
  });

  $effect(() => {
    if (gameRunning) confirmOpen = false;
  });
</script>

<section class="component-section" aria-labelledby="core-packages-heading">
  <header>
    <h3 id="core-packages-heading">启动所需组件</h3>
    <button type="button" class="lm-outline" disabled={checking || busy} onclick={checkAll}>
      <IconRefresh size={15} />
      {checking ? "正在检查…" : checkFailed ? "重新检查组件更新" : "检查组件更新"}
    </button>
  </header>
  {#if gameRunning}<p class="component-note">游戏运行中。可以检查更新，退出游戏后可安装组件。</p>{/if}
  {#if statusError}
    <div class="component-message" role="alert">
      <p class="lm-warning">无法读取本地组件状态：{statusError}</p>
      <button type="button" class="lm-outline" onclick={onrefresh}>重读本地状态</button>
    </div>
  {/if}
  {#each packages as pkg (pkg)}
    {@const status = statuses?.find((entry) => entry.package === pkg)}
    {@const check = checks[pkg]}
    {@const remote = check?.state === "ok" ? check.release.tag_name : null}
    {@const difference = remote ? compareVersions(status?.installed_version ?? null, remote) : null}
    {@const message = messages[pkg]}
    <article class="component-row" aria-label={`${pkg} 组件`}>
      <div class="component-line">
        <div>
          <h4>{pkg}</h4>
          <p>{pkg === "XXMI" ? "注入器" : "当前游戏核心"}{status?.installed_version ? ` · 本地版本 ${status.installed_version}` : status?.ready ? " · 本地版本未知" : ""}</p>
        </div>
        <div class="component-actions">
          <small class:lm-enabled={status?.ready} class:lm-warning={status && !status.ready}>
            {status ? status.ready ? "文件齐全" : status.installed_version ? "文件缺失" : "未安装" : statusError || statuses ? "状态不可用" : "读取中…"}
          </small>
          {#if status && !status.ready}
            <button type="button" class="lm-primary" onclick={() => requestInstall(status)} disabled={gameRunning || busy || checking || Boolean(statusError)}>
              {status.installed_version ? "重新安装" : "安装"} {pkg}
            </button>
          {:else if status?.ready && remote && difference === -1}
            <button type="button" class="lm-primary" onclick={() => requestInstall(status)} disabled={gameRunning || busy || checking || Boolean(statusError)}>
              更新到 {remote}
            </button>
          {:else if status?.ready && remote && difference === null}
            <button type="button" class="lm-outline" onclick={() => requestInstall(status)} disabled={gameRunning || busy || checking || Boolean(statusError)}>
              重新安装 {pkg}
            </button>
          {/if}
        </div>
      </div>
      {#if check?.state === "checking"}
        <p class="component-note" role="status">正在查询官方版本…</p>
      {:else if check?.state === "error" && check.message !== message?.text}
        <p class="component-note lm-warning" role="status">版本检查未完成：{check.message}</p>
      {:else if status?.ready && remote && difference !== -1}
        <p class="component-note">{difference === 0 ? "已是最新版本" : difference === 1 ? `本地版本高于已查到的官方版本 ${remote}` : `官方版本 ${remote} · 无法比较本地版本`}</p>
      {/if}
      {#if installing === pkg}
        <p class="component-note" role="status">{progress?.message ?? "正在确认官方发布版本…"}</p>
        <progress aria-label={`${pkg} 安装进度`} max="100" value={progress?.percent}></progress>
      {/if}
      {#if message}
        <p class="component-note" class:lm-warning={message.failed} class:lm-enabled={!message.failed} role="status">{message.text}</p>
      {/if}
      {#if status}
        <details>
          <summary class="lm-disclosure" aria-label={`${pkg} 组件详情`}>组件详情</summary>
          <p class="component-path">{status.package_dir}</p>
          {#if status.missing_files.length}<p>缺少文件：{status.missing_files.join("、")}</p>{/if}
        </details>
      {/if}
    </article>
  {/each}
</section>

<Dialog bind:open={confirmOpen} title={prompt ? `${prompt.action} ${prompt.package} ${prompt.tag}` : "安装组件"} confirmLabel="确认下载安装" onconfirm={install}>
  {#if prompt}
    <p>将从官方来源下载 {prompt.package} {prompt.tag}，校验签名后安装。</p>
    {#if prompt.local}<p>当前版本为 {prompt.local}。完成后将使用确认的版本。</p>
    {:else if prompt.action === "重新安装"}<p>本地版本未知。完成后将使用确认的版本。</p>{/if}
  {/if}
</Dialog>

<style>
  .component-section header, .component-line, .component-actions { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:8px 12px; }
  .component-section header { border-bottom: 1px solid var(--lm-line); padding-block: 14px; }
  h3 { font-size:16px; font-weight:630; }
  h4 { font-size:14px; font-weight:650; }
  .component-row { border-bottom: 1px solid var(--lm-line); padding-block: 16px; }
  .component-row:last-child { border-bottom: 0; }
  .component-note, details { margin-top:6px; color:var(--lm-sub); font-size:12px; overflow-wrap:anywhere; }
  .component-path { overflow-wrap:anywhere; font:12px/1.55 Consolas,monospace; }
  .component-message { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; padding-top:10px; }
  .component-message p { overflow-wrap:anywhere; }
  details summary { width: fit-content; color: var(--lm-accent); }
</style>
