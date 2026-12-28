<script lang="ts">
  import { api, type PresetDto } from "$lib/api";
  import { toast, toastError } from "$lib/toast.svelte";
  import { pushEscHandler, registerPopover, notifyPopoverOpened } from "$lib/esc";
  import { IconBookmark, IconClose } from "$lib/components/icons";
  import Dialog from "./Dialog.svelte";

  let {
    onapplied,
    block = false,
    applyDisabled = false,
  }: {
    onapplied: () => void;
    block?: boolean;
    applyDisabled?: boolean;
  } = $props();

  let open = $state(false);
  let presets = $state<PresetDto[]>([]);
  let newName = $state("");
  let busy = $state(false);
  let deleteTarget = $state<PresetDto | null>(null);
  let deleteConfirmOpen = $state(false);
  let trigger = $state<HTMLButtonElement>();

  const closeSelf = () => {
    open = false;
  };

  function closeAndFocus() {
    closeSelf();
    trigger?.focus({ preventScroll: true });
  }

  $effect(() => {
    return registerPopover(closeSelf);
  });

  $effect(() => {
    if (open) {
      notifyPopoverOpened(closeSelf);
      return pushEscHandler(() => {
        closeAndFocus();
        return true;
      });
    }
  });

  async function load() {
    try {
      presets = await api.listPresets();
    } catch (e) {
      toastError(String(e));
    }
  }

  function toggleOpen() {
    open = !open;
    if (open) void load();
  }

  async function save() {
    const name = newName.trim();
    if (!name || busy) return;
    busy = true;
    try {
      await api.savePreset(name);
      newName = "";
      await load();
      toast(`已保存预设「${name}」`);
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function apply(p: PresetDto) {
    if (busy || applyDisabled) return;
    busy = true;
    try {
      await api.applyPreset(p.id, p.name);
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
      closeAndFocus();
      onapplied(); // 成功与部分失败都刷新（后端可能已部分应用）
    }
  }

  function requestRemove(p: PresetDto) {
    if (busy) return;
    deleteTarget = p;
    deleteConfirmOpen = true;
  }

  async function remove(p: PresetDto) {
    if (busy) return;
    busy = true;
    try {
      await api.deletePreset(p.id);
      await load();
    } catch (e) {
      toastError(String(e));
    } finally {
      busy = false;
      deleteTarget = null;
    }
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (!e.isComposing && e.key === "Escape" && open && !deleteConfirmOpen) {
      e.stopPropagation();
      closeAndFocus();
    }
  }}
/>

<div class="lm-preset">
  <button
    bind:this={trigger}
    type="button"
    class="lm-plain lm-preset-trigger"
    class:lm-preset-block={block}
    aria-label="预设"
    aria-expanded={open}
    onclick={toggleOpen}
  >
    <IconBookmark size={15} />
    <span>预设</span>
  </button>
  {#if open}
    <button
      type="button"
      class="lm-preset-backdrop"
      aria-label="关闭预设菜单"
      tabindex="-1"
      onclick={closeAndFocus}
    ></button>
    <div class="lm-popover lm-preset-pop" class:lm-preset-pop-block={block}>
      <div class="lm-preset-head">
        <span>Mod 预设方案</span>
        <small>{presets.length} 个</small>
      </div>

      <div class="lm-preset-list">
        {#each presets as p (p.id)}
          <div class="lm-preset-row">
            <button
              type="button"
              class="lm-option lm-preset-apply"
              disabled={busy || applyDisabled}
              title={applyDisabled ? "游戏运行期间暂不支持应用预设" : `应用预设 ${p.name}`}
              onclick={() => apply(p)}
            >
              <IconBookmark size={15} />
              <span class="lm-preset-name">{p.name}</span>
            </button>
            <button
              type="button"
              class="lm-icon lm-preset-del"
              title="删除预设「{p.name}」"
              aria-label="删除预设 {p.name}"
              disabled={busy}
              onclick={(e) => {
                e.stopPropagation();
                requestRemove(p);
              }}
            >
              <IconClose size={13} />
            </button>
          </div>
        {:else}
          <div class="lm-preset-empty">暂无预设，保存当前启用为预设</div>
        {/each}
      </div>

      <hr />

      <div class="lm-preset-save">
        <input
          bind:value={newName}
          placeholder="保存当前启用为预设…"
          aria-label="预设名称"
          class="lm-field lm-preset-input"
          onkeydown={(e) => !e.isComposing && e.key === "Enter" && save()}
        />
        <button
          type="button"
          class="lm-primary lm-preset-save-btn"
          disabled={!newName.trim() || busy}
          onclick={save}
        >
          保存
        </button>
      </div>
    </div>
  {/if}
</div>

<Dialog
  bind:open={deleteConfirmOpen}
  title="删除预设"
  confirmLabel="删除预设"
  danger
  onconfirm={() => {
    if (deleteTarget) void remove(deleteTarget);
  }}
>
  {#if deleteTarget}
    <p>确定删除预设「{deleteTarget.name}」吗？</p>
    <p style="margin-top: 10px">删除后不会影响当前已启用的 Mod，但该预设无法恢复。</p>
  {/if}
</Dialog>

<style>
  .lm-preset {
    position: relative;
    display: inline-flex;
  }
  .lm-preset-trigger {
    gap: 7px;
  }
  .lm-preset-trigger > :global(svg) {
    color: var(--lm-accent);
  }
  .lm-preset-block {
    width: 100%;
    justify-content: center;
  }
  .lm-preset-backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: transparent;
    cursor: default;
  }
  .lm-preset-pop {
    position: absolute;
    z-index: 50;
    top: calc(100% + 6px);
    right: 0;
    width: 280px;
    padding: 5px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .lm-preset-pop-block {
    top: auto;
    bottom: calc(100% + 6px);
    left: 0;
    right: 0;
    width: auto;
  }
  .lm-preset-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 3px 8px 5px;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-preset-list {
    display: flex;
    flex-direction: column;
    gap: 1px;
    max-height: 208px;
    overflow-y: auto;
  }
  .lm-preset-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .lm-preset-apply {
    flex: 1 1 auto;
    min-width: 0;
  }
  .lm-preset-apply > :global(svg) {
    color: var(--lm-sub);
  }
  .lm-preset-name {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lm-preset-del {
    width: 28px;
    height: 28px;
    color: var(--lm-sub);
    flex: none;
  }
  .lm-preset-del:not(:disabled):hover {
    color: var(--lm-bad);
    background: var(--lm-hover);
  }
  .lm-preset-empty {
    padding: 14px 8px;
    text-align: center;
    font-size: 12px;
    color: var(--lm-sub);
  }
  .lm-preset-save {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 0 0;
  }
  .lm-preset-input {
    height: 32px;
    min-width: 0;
    flex: 1;
    padding: 0 10px;
    background: var(--lm-canvas);
    font-size: 12px;
  }
  .lm-preset-save-btn {
    height: 32px;
    padding: 0 12px;
    flex: none;
  }
</style>
