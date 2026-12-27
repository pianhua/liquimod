<script lang="ts">
  import type { CategoryDto } from "$lib/api";
  import {
    IconPower,
    IconPowerOff,
    IconTag,
    IconUser,
    IconTrash,
    IconClose,
  } from "$lib/components/icons";

  let {
    selectedCount,
    selectionKey = undefined,
    externalCount = 0,
    categories,
    destructiveLocked = false,
    onEnableAll,
    onDisableAll,
    onMoveCategory,
    onReassignCharacter,
    onUninstallAll,
    onClearSelection,
  }: {
    selectedCount: number;
    /** 选择集合变化标识：即使数量不变，集合变化也重置卸载确认态。 */
    selectionKey?: string | number;
    externalCount?: number;
    categories: CategoryDto[];
    destructiveLocked?: boolean;
    onEnableAll: () => void;
    onDisableAll: () => void;
    onMoveCategory: (categoryId: number | null) => void;
    onReassignCharacter: () => void;
    onUninstallAll: () => void;
    onClearSelection: () => void;
  } = $props();

  let showCategoryMenu = $state(false);
  let isConfirmingDelete = $state(false);
  let selectedExternalCount = $derived(
    Math.min(selectedCount, Math.max(0, externalCount)),
  );
  let selectedManagedCount = $derived(selectedCount - selectedExternalCount);

  $effect(() => {
    // 选择集合或数量变化、清空、运行态锁定变化时，退出旧确认态
    void selectedCount;
    void selectionKey;
    void destructiveLocked;
    isConfirmingDelete = false;
  });
</script>

{#if selectedCount > 0}
  <div class="lm-batch" role="toolbar" aria-label="批量操作栏">
    <div class="lm-batch-count">
      <span class="lm-batch-dot" aria-hidden="true"></span>
      <span>已选中 {selectedCount} 项</span>
    </div>

    <span class="lm-batch-sep" aria-hidden="true"></span>

    <button
      type="button"
      class="lm-plain lm-enabled"
      title="启用所有选中的 Mod"
      onclick={onEnableAll}
    >
      <IconPower size={14} />
      <span>启用</span>
    </button>

    <button
      type="button"
      class="lm-plain"
      title="禁用所有选中的 Mod"
      onclick={onDisableAll}
    >
      <IconPowerOff size={14} />
      <span>禁用</span>
    </button>

    <div class="relative">
      <button
        type="button"
        class="lm-plain"
        title="批量移动到分类"
        aria-haspopup="menu"
        aria-expanded={showCategoryMenu}
        onclick={() => (showCategoryMenu = !showCategoryMenu)}
      >
        <IconTag size={14} />
        <span>分类</span>
      </button>

      {#if showCategoryMenu}
        <div class="lm-popover lm-batch-menu" role="menu" aria-label="批量移动到分类">
          <button
            type="button"
            role="menuitem"
            class="lm-option"
            onclick={() => {
              onMoveCategory(null);
              showCategoryMenu = false;
            }}
          >
            <span>角色（默认）</span>
          </button>
          {#each categories as c (c.id)}
            <button
              type="button"
              role="menuitem"
              class="lm-option"
              onclick={() => {
                onMoveCategory(c.id);
                showCategoryMenu = false;
              }}
            >
              <span class="truncate">{c.name}</span>
            </button>
          {/each}
          {#if categories.length === 0}
            <p class="lm-batch-empty" style="color: var(--lm-sub)">还没有自定义分类</p>
          {/if}
        </div>
      {/if}
    </div>

    <button
      type="button"
      class="lm-plain"
      title={destructiveLocked ? "游戏运行期间暂不支持重新分配角色" : "批量重新分配所属角色"}
      disabled={destructiveLocked}
      onclick={onReassignCharacter}
    >
      <IconUser size={14} />
      <span>换角色</span>
    </button>

    {#if isConfirmingDelete}
      <div class="lm-batch-confirm">
        <span>
          {#if selectedExternalCount > 0 && selectedManagedCount > 0}
            确认卸载 {selectedManagedCount} 项并断开 {selectedExternalCount} 项外部连接？
          {:else if selectedExternalCount > 0}
            确认断开 {selectedExternalCount} 项外部连接？
          {:else}
            确认卸载{selectedCount}项？
          {/if}
        </span>
        <button
          type="button"
          class="lm-solid lm-batch-small"
          disabled={destructiveLocked}
          onclick={() => {
            if (destructiveLocked) return;
            isConfirmingDelete = false;
            onUninstallAll();
          }}
        >
          确定
        </button>
        <button
          type="button"
          class="lm-plain lm-batch-small"
          onclick={() => (isConfirmingDelete = false)}
        >
          取消
        </button>
      </div>
    {:else}
      <button
        type="button"
        class="lm-plain lm-danger"
        title={destructiveLocked ? "游戏运行期间暂不支持卸载" : "批量卸载所有选中的 Mod"}
        disabled={destructiveLocked}
        onclick={() => (isConfirmingDelete = true)}
      >
        <IconTrash size={14} />
        <span>卸载</span>
      </button>
    {/if}

    <span class="lm-batch-sep" aria-hidden="true"></span>

    <button
      type="button"
      class="lm-icon"
      title="取消选择 (Esc)"
      aria-label="取消选择 (Esc)"
      onclick={onClearSelection}
    >
      <IconClose size={14} />
    </button>
  </div>
{/if}

<style>
  .lm-batch {
    position: absolute;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 6px;
    background: var(--lm-raise);
    border: 1px solid var(--lm-border);
    border-radius: 99px;
    box-shadow: var(--lm-shadow);
    white-space: nowrap;
    max-width: calc(100% - 24px);
  }
  .lm-batch-count {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 8px 0 10px;
    height: 33px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--lm-accent);
    flex: none;
  }
  .lm-batch-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--lm-accent);
    flex: none;
  }
  .lm-batch-sep {
    width: 1px;
    height: 16px;
    background: var(--lm-border);
    margin: 0 4px;
    flex: none;
  }
  .lm-batch-menu {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 0;
    z-index: 50;
    min-width: 156px;
  }
  .lm-batch-menu .lm-option {
    justify-content: flex-start;
  }
  .lm-batch-empty {
    font-size: 12px;
    padding: 6px 10px;
  }
  .lm-batch-confirm {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 4px 0 10px;
    font-size: 12px;
    color: var(--lm-bad);
  }
  .lm-batch-small {
    height: 27px;
    padding: 0 9px;
    font-size: 12px;
    border-radius: 7px;
  }
</style>
