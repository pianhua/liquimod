<script lang="ts">
  import type { CategoryDto } from "$lib/api";
  import { IconFolderPlus } from "$lib/components/icons";
  import MenuPopover, { type MenuOption } from "./MenuPopover.svelte";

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

  let anchor = $state<HTMLButtonElement | null>(null);

  function option(id: number | null, name: string): MenuOption {
    return {
      id: String(id),
      label: name,
      chosen: current === id,
      action: () => {
        if (current !== id) onpick(id);
      },
    };
  }
</script>

<button
  bind:this={anchor}
  type="button"
  class={showLabel ? "lm-outline" : "lm-icon"}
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
  <MenuPopover
    {anchor}
    label="移到分类"
    options={[
      option(null, "角色（默认）"),
      ...categories.map((c) => option(c.id, c.name)),
      ...(categories.length ? [] : [{
        id: "empty",
        label: "还没有自定义分类，在左侧边栏新建",
        disabled: true,
      }]),
    ]}
    onclose={() => (open = false)}
  />
{/if}
