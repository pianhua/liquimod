<script lang="ts">
  import type { CategoryDto } from "$lib/api";
  import { IconFolderPlus, IconCheckCircle } from "$lib/components/icons";

  let {
    categories,
    current,
    label,
    showLabel = false,
    onpick,
  }: {
    categories: CategoryDto[];
    current: number | null;
    label: string;
    /** 在按钮上显示可见文字标签（用于详情面板等非紧凑操作区）。 */
    showLabel?: boolean;
    onpick: (id: number | null) => void;
  } = $props();

  let open = $state(false);

  function pick(id: number | null) {
    open = false;
    if (id !== current) onpick(id);
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      open = false;
    }
  }}
/>

<div class="relative lm-catmenu">
  <button
    type="button"
    class="lm-outline"
    class:lm-icon={!showLabel}
    aria-label={label}
    title="移到分类"
    aria-expanded={open}
    aria-haspopup="menu"
    onclick={() => (open = !open)}
  >
    <IconFolderPlus size={14} />
    {#if showLabel}<span>分类</span>{/if}
  </button>
  {#if open}
    <button
      type="button"
      class="lm-catbackdrop"
      aria-label="关闭分类菜单"
      tabindex="-1"
      onclick={() => (open = false)}
    ></button>
    <div class="lm-popover lm-catpop" role="menu" aria-label="移到分类">
      <button
        type="button"
        role="menuitemradio"
        aria-checked={current === null}
        class="lm-option"
        class:lm-chosen={current === null}
        onclick={() => pick(null)}
      >
        <span>角色（默认）</span>
        {#if current === null}
          <IconCheckCircle size={15} />
        {/if}
      </button>
      {#each categories as c (c.id)}
        <button
          type="button"
          role="menuitemradio"
          aria-checked={current === c.id}
          class="lm-option"
          class:lm-chosen={current === c.id}
          onclick={() => pick(c.id)}
        >
          <span class="truncate">{c.name}</span>
          {#if current === c.id}
            <IconCheckCircle size={15} />
          {/if}
        </button>
      {/each}
      {#if categories.length === 0}
        <p class="text-xs text-secondary px-2.5 py-2" style="color: var(--lm-sub)">还没有自定义分类，在左侧边栏底部新建</p>
      {/if}
    </div>
  {/if}
</div>

<style>
  .lm-catmenu {
    display: inline-flex;
  }
  .lm-catbackdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: transparent;
    cursor: default;
  }
  .lm-catpop {
    position: absolute;
    right: 0;
    top: 38px;
    z-index: 50;
    min-width: 168px;
  }
  .lm-catpop .lm-option {
    justify-content: flex-start;
  }
  .lm-catpop .lm-option.lm-chosen :global(svg) {
    margin-left: auto;
    color: var(--lm-accent);
    width: 15px;
    height: 15px;
  }
</style>
