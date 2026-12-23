<script lang="ts">
  import type { CategoryDto, CharacterSummary, ModDto } from "$lib/api";
  import { portraitVars } from "$lib/portraits";
  import OrbitArt from "./OrbitArt.svelte";
  import Toggle from "./Toggle.svelte";
  import { IconStar, IconLink, IconFolder } from "$lib/components/icons";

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
    /** 所属角色：用于立绘色调与取景参数 */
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
    onselect?: (e: MouseEvent) => void;
    oncheck?: (checked: boolean) => void;
    onmenu?: (e: MouseEvent, mod: ModDto) => void;
  } = $props();

  let failedThumb = $state<string | null>(null);
  let isExternal = $derived(mod.storage_kind === "external");
  let sourceOffline = $derived(isExternal && mod.source_available === false);
  let switchDisabled = $derived(sourceOffline || disabledReason !== "");
  let switchTitle = $derived(sourceOffline ? "外部源离线" : disabledReason);
  let hasThumb = $derived(Boolean(mod.thumb) && failedThumb !== mod.thumb);
  let badgeText = $derived(
    isExternal
      ? sourceOffline
        ? "离线"
        : "外部"
      : mod.active_variant || (mod.variants && mod.variants.length > 0 ? mod.variants[0].name : ""),
  );

  function fmtSize(b: number): string {
    if (b < 0) return "—";
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
    return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function onCardClick(e: MouseEvent) {
    if ((e.target as HTMLElement).closest("button, input, select, a, [role='switch']")) return;
    onselect?.(e);
  }

  function onCardKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      if ((e.target as HTMLElement).closest("button, input, select, a, [role='switch']")) return;
      e.preventDefault();
      onselect?.(e as unknown as MouseEvent);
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
    aria-label={`查看 ${mod.name}`}
    title={`查看 ${mod.name}`}
    onclick={(e) => {
      e.stopPropagation();
      onselect?.(e);
    }}
  >
    <div
      class="lm-art"
      class:lm-noart={!hasThumb}
      style={portraitVars(character?.image)}
    >
      {#if hasThumb}
        <OrbitArt id={`lm-card-sky-${mod.id}`} />
        <span class="lm-cameo">
          <img
            src={mod.thumb}
            alt={mod.name}
            draggable="false"
            onerror={() => (failedThumb = mod.thumb)}
          />
        </span>
      {:else}
        {#if isExternal}
          <IconLink size={22} />
        {:else}
          <IconFolder size={22} />
        {/if}
        <span>暂无预览图</span>
      {/if}
    </div>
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
      <small>
        {fmtSize(mod.size_bytes)} · {mod.file_count < 0 ? "—" : mod.file_count} 个文件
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
  .lm-card-switch {
    display: inline-flex;
  }
  .lm-modrow:hover .lm-favorite,
  .lm-modrow:focus-within .lm-favorite {
    opacity: 1;
  }
  .lm-cardcheck {
    position: absolute;
    top: 9px;
    right: 42px;
    z-index: 2;
    width: 26px;
    height: 26px;
    border-radius: 6px;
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
  .lm-cardcheck.lm-cardcheck-on {
    color: var(--lm-accent);
  }
  .lm-cardcheck:focus-visible {
    opacity: 1;
    outline: 2px solid var(--lm-accent);
    outline-offset: 2px;
  }
</style>
