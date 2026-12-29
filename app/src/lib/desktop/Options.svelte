<script lang="ts">
  import { onMount } from "svelte";
  import { api, type DesktopOptions, type DesktopStatus } from "$lib/api";
  import { IconMonitor } from "$lib/components/icons";

  const shortcuts = ["Ctrl+Alt+M", "Ctrl+Alt+Q", "Ctrl+Shift+Space", "Alt+Shift+M"];
  let status = $state.raw<DesktopStatus>();
  let busy = $state(false);
  let error = $state("");

  async function sync(options?: DesktopOptions) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      status = options ? await api.setDesktopOptions(options) : await api.desktopStatus();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
  onMount(() => { void sync(); });

  async function choose(el: HTMLSelectElement) {
    if (status) await sync({ ...status.active, shortcut: el.value || null });
    el.value = status?.active.shortcut ?? "";
  }
</script>

<div class="lm-setting">
  <div><b>关闭主窗口时最小化到托盘</b><p>保持后台运行。右键托盘图标可打开小窗或退出。</p></div>
  <div>
    <button type="button" class="lm-sw" role="switch" aria-label="关闭主窗口时最小化到托盘"
      aria-checked={status?.active.close_to_tray ?? false} disabled={busy || !status}
      onclick={() => status && sync({ ...status.active, close_to_tray: !status.active.close_to_tray })}></button>
  </div>
</div>
<div class="lm-setting">
  <div><b>全局快捷键</b><p>显示或隐藏置顶小窗，仅在 LiquiMod 运行时生效。</p></div>
  <div>
    <select class="lm-field" aria-label="置顶小窗全局快捷键" value={status?.active.shortcut ?? ""}
      disabled={busy || !status} onchange={(e) => choose(e.currentTarget)}>
      <option value="">关闭</option>
      {#each shortcuts as key}
        <option value={key}>{key.replaceAll("+", " + ")}</option>
      {/each}
    </select>
  </div>
</div>
<div class="lm-setting">
  <div><b>置顶小窗</b><p>独立显示在其他窗口上方。按 Esc 可关闭小窗。</p></div>
  <div><button type="button" class="lm-plain" onclick={() => api.openQuick().catch((e) => error = String(e))}><IconMonitor />打开小窗</button></div>
</div>
{#if error || status?.warning}
  <p role="alert">{error || status?.warning}
    <button class="lm-plain" type="button" onclick={() => sync()} disabled={busy}>重新读取</button>
  </p>
{/if}

<style>
  select { width: 182px; padding-right: 6px; }
  option { background: var(--lm-panel); }
  [role="alert"] { color: var(--lm-warn); padding-top: 12px; overflow-wrap: anywhere; }
  @container (max-width: 580px) { .lm-setting { gap: 12px; } }
  @container (max-width: 460px) { .lm-setting { align-items: flex-start; flex-direction: column; } }
</style>
