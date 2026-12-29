<script lang="ts">
  import { IconRefresh } from "$lib/components/icons";
  import { currentManagement } from "$lib/management/store.svelte";
  import { OnlineStore } from "./store.svelte";
  import TransferRow from "./TransferRow.svelte";

  const online = currentManagement()?.online ?? new OnlineStore();
  const release = $derived(online.release);
  const queue = online.updates;
  const status = $derived(online.checking ? "正在访问官方发布页…"
    : online.updateError && release ? "检查失败，以下为上次读取的结果"
    : !release ? "手动检查 GitHub 官方发布页"
    : release.available ? "可更新到 v" + release.latest
    : release.latest === release.current ? "与官方最新版本号相同" : "当前版本高于公开版本");
</script>

<section aria-label="软件更新" class="updates">
  <div class="lm-setting">
    <div>
      <b>软件更新</b>
      <p role="status">{status}</p>
    </div>
    <button type="button" class="lm-outline" disabled={online.checking || queue.busy}
      onclick={() => online.check()}><IconRefresh size={15}/>检查更新</button>
  </div>
  {#if online.updateError}
    <p role="alert">{online.updateError}</p>
  {/if}
  {#if release}
    <div class="version">
      <strong>v{release.latest}</strong>
      <small>{release.published} · {release.include_preview ? "含测试版" : "仅正式版"}</small>
    </div>
    {#if release.files.length}
      <p class="notice">{release.available
        ? "下载后自动核对 SHA-256。请先退出游戏和 LiquiMod，再手动安装。"
        : "以下是同版本的官方包。重新安装会替换本地构建，请先备份配置和仓库。"}</p>
      {#each release.files as file (file.id)}
        {@const setup = file.name.endsWith(".exe")}
        <TransferRow {file} {queue} title={setup ? "安装程序" : "便携版"} disabled={online.checking}
          description={setup ? "点击文件夹图标定位下载文件，退出应用后运行安装程序，按提示完成安装。"
            : "点击文件夹图标定位压缩包。退出应用并备份配置和仓库，解压到新文件夹，保留原有数据。"} />
      {/each}
    {/if}
    {#if release.notes}
      <details>
        <summary class="lm-disclosure">更新内容</summary>
        <div role="region" aria-label="版本说明">{release.notes}</div>
      </details>
    {/if}
  {/if}
</section>

<style>
  .updates { margin-top: 18px; font-size: 13px; text-align: left; }
  .updates .lm-setting { padding: 12px 0; }
  .updates p { color: var(--lm-sub); font-size: 13px; line-height: 20px; }
  .updates .notice { font-size: 12px; margin: 12px 0 4px; }
  .updates p[role=alert] { color: var(--lm-bad); margin-top: 10px; }
  .version { display: flex; gap: 12px; margin-top: 16px; align-items: baseline; }
  .version strong { font-size: 15px; color: var(--lm-ink); }
  .updates small { color: var(--lm-sub); font-size: 12px; }
  details { margin-top: 8px; }
  summary { width: fit-content; color: var(--lm-accent); }
  details > div {
    padding: 8px 14px; margin-top: 8px; border-left: 2px solid var(--lm-border);
    white-space: pre-wrap; overflow-wrap: anywhere;
    user-select: text; color: var(--lm-sub); line-height: 1.75; overscroll-behavior: contain;
  }
</style>
