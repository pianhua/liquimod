<script lang="ts">
  import { fmtSize } from "$lib/modFormat";
  import type { CategoryDto, CharacterSummary, ModDto } from "$lib/api";
  import ModPreview from "./ModPreview.svelte";
  import TagLine from "./TagLine.svelte";
  import { currentTags } from "$lib/tagStore.svelte";
  const tagStore = currentTags();
  import Toggle from "./Toggle.svelte";
  import { IconStar } from "$lib/components/icons";

  let {
    mod,
    categories = [],
    character = undefined,
    selected = false,
    checked = false,
    isMultiSelectMode = false,
    mutationLocked = false,
    pending = false,
    disabledReason = "",
    ontoggle,
    ontogglefavorite,
    onselect,
    oncheck,
    onmenu,
  }: {
    mod: ModDto;
    categories?: CategoryDto[];
    /** 所属角色：用于预览背景色调 */
    character?: CharacterSummary;
    selected?: boolean;
    checked?: boolean;
    isMultiSelectMode?: boolean;
    mutationLocked?: boolean;
    pending?: boolean;
    /** 开关禁用原因（与后端一致），作为 title 提示 */
    disabledReason?: string;
    ontoggle: (next: boolean) => void;
    ontogglefavorite?: () => void;
    onselect?: (e: MouseEvent | KeyboardEvent) => void;
    oncheck?: (checked: boolean) => void;
    onmenu?: (e: MouseEvent, mod: ModDto) => void;
  } = $props();

  let isExternal = $derived(mod.storage_kind === "external");
  let sourceOffline = $derived(isExternal && mod.source_available === false);
  let switchDisabled = $derived(sourceOffline || disabledReason !== "");
  let switchTitle = $derived(sourceOffline ? "外部源离线" : disabledReason);
  let badgeText = $derived(
    isExternal
      ? sourceOffline
        ? "离线"
        : "外部"
      : mod.active_variant || (mod.variants && mod.variants.length > 0 ? mod.variants[0].name : ""),
  );

  function onCardClick(e: MouseEvent) {
    if ((e.target as HTMLElement).closest("button, input, select, a, [role='switch']")) return;
    onselect?.(e);
  }

  function onCardKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      if ((e.target as HTMLElement).closest("button, input, select, a, [role='switch']")) return;
      e.preventDefault();
      onselect?.(e);
    }
  }

  function handleFavoriteClick(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    ontogglefavorite?.();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  role="listitem"
  tabindex="0"
  aria-label={mod.name}
  data-mod-id={mod.id}
  data-selected={selected}
  class="lm-modrow group cursor-pointer select-none outline-none"
  class:lm-selected={selected}
  class:lm-checked={checked}
  onkeydown={onCardKeydown}
  onclick={onCardClick}
  oncontextmenu={(e) => {
    if (onmenu) {
      e.preventDefault();
      e.stopPropagation();
      onmenu(e, mod);
    }
  }}
>
  <button
    type="button"
    class="lm-choose"
    title={`查看 ${mod.name}`}
    onclick={(e) => {
      e.stopPropagation();
      onselect?.(e);
    }}
  >
    <span class="sr-only">查看</span>
    <ModPreview
      thumb={mod.thumb}
      name={mod.name}
      characterImage={character?.image}
      external={isExternal}
    />
    <div class="lm-rowtext">
      <div>
        <b title={mod.name}>{mod.name}</b>
        {#if badgeText}
          <small
            class="lm-badge"
            class:lm-warning={isExternal && sourceOffline}
            title={isExternal
              ? sourceOffline
                ? "外部源目录当前不可访问"
                : "直接连接外部文件夹，LiquiMod 不会复制或删除源文件"
              : `当前变体：${badgeText}`}
          >
            {badgeText}
          </small>
        {/if}
      </div>
      <small class="card-meta">
        {#if tagStore?.byMod.has(mod.id)}
          <span>{fmtSize(mod.size_bytes)} · </span><TagLine id={mod.id} compact />
        {:else}
          {fmtSize(mod.size_bytes)} · {mod.file_count < 0 ? "—" : mod.file_count} 个文件
        {/if}
      </small>
    </div>
  </button>

  <span class="lm-card-switch" role="presentation" onclick={(e) => e.stopPropagation()}>
    <Toggle
      checked={mod.enabled}
      disabled={switchDisabled}
      pending={pending}
      title={switchTitle}
      ariaLabel={`启用 ${mod.name}`}
      onchange={(next) => ontoggle(next)}
    />
  </span>

  <!-- 多选：放在右上收藏按钮旁，避免遮挡左上角角标 -->
  <button
    type="button"
    class="lm-cardcheck"
    class:lm-cardcheck-on={checked || isMultiSelectMode}
    aria-label="选择此 Mod"
    aria-pressed={checked}
    title={checked ? "取消选择" : "多选"}
    onclick={(e) => {
      e.stopPropagation();
      oncheck?.(!checked);
    }}
  >
    {#if checked}
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m5 12 5 5 9-10" />
      </svg>
    {/if}
  </button>

  <button
    type="button"
    class="lm-favorite"
    class:lm-liked={Boolean(mod.is_favorite)}
    aria-label={mod.is_favorite ? "取消喜爱" : "标为喜爱"}
    aria-pressed={Boolean(mod.is_favorite)}
    title={mod.is_favorite ? "取消喜爱" : "标为喜爱（置顶）"}
    onclick={handleFavoriteClick}
  >
    <IconStar size={14} filled={Boolean(mod.is_favorite)} />
  </button>
</div>

<style>
  .lm-rowtext > .card-meta { display: flex; align-items: center; gap: 6px; }
  .lm-card-switch {
    display: inline-flex;
  }
  .lm-modrow:hover .lm-favorite,
  .lm-modrow:focus-within .lm-favorite {
    opacity: 1;
  }
  .lm-cardcheck {
    position: absolute;
    top: 8px;
    right: 44px;
    z-index: 2;
    width: 28px;
    height: 28px;
    border-radius: var(--lm-r);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--lm-accent);
    background: color-mix(in srgb, var(--lm-panel) 78%, transparent);
    box-shadow: inset 0 0 0 1px var(--lm-border);
    opacity: 0;
    transition: opacity 0.15s;
  }
  .lm-modrow:hover .lm-cardcheck,
  .lm-modrow:focus-within .lm-cardcheck,
  .lm-cardcheck.lm-cardcheck-on {
    opacity: 1;
  }
  .lm-cardcheck[aria-pressed=true] {
    background: var(--lm-accent);
    color: var(--lm-on);
    box-shadow: 0 2px 6px #07142424;
  }
  .lm-cardcheck:focus-visible {
    opacity: 1;
    outline: 2px solid var(--lm-accent);
    outline-offset: 2px;
  }
</style>
