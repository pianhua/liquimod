<script lang="ts">
  import { currentLibrary } from "$lib/libraryContext";
  const library = currentLibrary();
  import type { CategoryDto } from "$lib/api";
  import {
    IconPower,
    IconPowerOff,
    IconTag,
    IconFolderPlus,
    IconUser,
    IconTrash,
    IconClose,
  } from "$lib/components/icons";

  import MenuPopover, { type MenuOption } from "./MenuPopover.svelte";

  let {
    selectedCount,
    hiddenSelectionCount = 0,
    categories,
    destructiveLocked = false,
    enableReason = "",
    disableReason = "",
    enableHint = "启用所有选中的 Mod",
    uninstallLabel = "卸载",
    entityLabel = "角色",
    onEnableAll,
    onDisableAll,
    onEditTags,
    onMoveCategory,
    onReassignCharacter,
    onRequestUninstall,
    onClearSelection,
  }: {
    selectedCount: number;
    hiddenSelectionCount?: number;
    categories: CategoryDto[];
    destructiveLocked?: boolean;
    enableReason?: string;
    disableReason?: string;
    enableHint?: string;
    uninstallLabel?: string;
    entityLabel?: string;
    onEnableAll: () => void;
    onDisableAll: () => void;
    onEditTags?: () => void;
    onMoveCategory: (categoryId: number | null) => void;
    onReassignCharacter: () => void;
    /** 所有入口共用父级确认弹窗，工具栏不直接执行卸载。 */
    onRequestUninstall: () => void;
    onClearSelection: () => void;
  } = $props();

  let anchor = $state<HTMLButtonElement | null>(null);
  let showCategoryMenu = $state(false);
  let categoryOptions = $derived<MenuOption[]>([
    { id: "default", label: "角色（默认）", action: () => onMoveCategory(null) },
    ...categories.map((c) => ({ id: String(c.id), label: c.name, action: () => onMoveCategory(c.id) })),
    ...(categories.length ? [] : [{ id: "empty", label: "还没有自定义分类", disabled: true }]),
  ]);

  function navigate(e: KeyboardEvent & { currentTarget: HTMLElement }) {
    if (e.defaultPrevented || e.isComposing || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index === -1) return;
    e.preventDefault();
    const offset = e.key === "ArrowLeft" ? -1 : 1;
    const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : (index + offset + buttons.length) % buttons.length;
    buttons[next].focus({ preventScroll: true });
  }

  $effect(() => {
    if (!selectedCount) showCategoryMenu = false;
  });
</script>

{#if selectedCount > 0}
  <div class="lm-batch-wrap">
    <div class="lm-batch" role="toolbar" tabindex="-1" aria-label="批量操作栏" onkeydown={navigate}>
      <span class="lm-batch-count" role="status">
        已选中 {selectedCount} 项
        {#if hiddenSelectionCount}
          <small title="这些选中的 Mod 不在当前筛选结果中">含 {hiddenSelectionCount} 项隐藏</small>
        {/if}
      </span>
      <span class="lm-batch-sep" aria-hidden="true"></span>

      {#if !library?.resourceOnly}
        <button
          type="button"
          class="lm-plain lm-enabled"
          aria-label="启用"
          title={enableReason || enableHint}
          disabled={!!enableReason}
          onclick={onEnableAll}
        >
          <IconPower size={16} />
          <span>启用</span>
        </button>
        <button
          type="button"
          class="lm-plain"
          aria-label="禁用"
          title={disableReason || "禁用所有选中的 Mod"}
          disabled={!!disableReason}
          onclick={onDisableAll}
        >
          <IconPowerOff size={16} />
          <span>禁用</span>
        </button>
      {/if}
      {#if onEditTags}
        <button
          type="button"
          class="lm-plain"
          aria-label="批量编辑标签"
          title="批量编辑标签"
          onclick={onEditTags}
        >
          <IconTag size={16} />
          <span>标签</span>
        </button>
      {/if}
      <button
        type="button"
        class="lm-plain"
        bind:this={anchor}
        title="批量移动到分类"
        aria-label="分类"
        aria-haspopup="menu"
        aria-expanded={showCategoryMenu}
        onclick={() => (showCategoryMenu = !showCategoryMenu)}
      >
        <IconFolderPlus size={16} />
        <span>分类</span>
      </button>
      <button
        type="button"
        class="lm-plain"
        aria-label="换{entityLabel}"
        title={destructiveLocked ? `游戏运行期间暂不支持重新分配${entityLabel}` : `批量重新分配所属${entityLabel}`}
        disabled={destructiveLocked}
        onclick={onReassignCharacter}
      >
        <IconUser size={16} />
        <span>换{entityLabel}</span>
      </button>
      <button
        type="button"
        class="lm-plain lm-danger"
        aria-label={uninstallLabel}
        title={destructiveLocked ? `游戏运行期间暂不支持${uninstallLabel}` : `批量${uninstallLabel}选中的 Mod`}
        disabled={destructiveLocked}
        onclick={onRequestUninstall}
      >
        <IconTrash size={16} />
        <span>{uninstallLabel}</span>
      </button>
      <span class="lm-batch-sep" aria-hidden="true"></span>
      <button
        type="button"
        class="lm-icon"
        title="取消选择 (Esc)"
        aria-label="取消选择 (Esc)"
        onclick={onClearSelection}
      >
        <IconClose size={16} />
      </button>
    </div>

    {#if showCategoryMenu}
      <MenuPopover
        {anchor}
        label="批量移动到分类"
        options={categoryOptions}
        onclose={() => (showCategoryMenu = false)}
      />
    {/if}
  </div>
{/if}

<style>
  /* 由列表实际宽度决定密度，给最后一行和详情面板留出完整的点击区域。 */
  .lm-batch-wrap {
    flex: none;
    margin: 8px 12px 16px;
    container-type: inline-size;
    display: flex;
    justify-content: center;
  }
  .lm-batch {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 4px;
    max-width: 100%;
    background: var(--lm-floating);
    backdrop-filter: var(--lm-glass-filter);
    border: 1px solid var(--lm-line);
    border-radius: var(--lm-sheet-radius);
    box-shadow: var(--lm-shadow);
    white-space: nowrap;
  }
  .lm-batch-count {
    padding: 0 8px;
    font-size: 12px;
    font-weight: 600;
    color: var(--lm-accent);
    font-variant-numeric: tabular-nums;
  }
  .lm-batch-sep {
    width: 1px;
    height: 16px;
    background: var(--lm-border);
    margin: 0 4px;
  }
  .lm-batch-count small { display: block; color: var(--lm-sub); font-size: 11px; }
  .lm-batch button { border-radius: var(--lm-pill); }
  .lm-batch .lm-plain { padding: 0 8px; }
  @container (max-width: 618px) {
    .lm-batch .lm-plain { width: 34px; padding: 0; }
    .lm-plain span { display: none; }
  }
  @container (max-width: 340px) {
    .lm-batch .lm-plain, .lm-batch .lm-icon { width: 30px; }
    .lm-batch-count { padding: 0 4px; }
    .lm-batch-sep { margin: 0 1px; }
  }
</style>
