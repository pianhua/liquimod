<script lang="ts">
  import { fmtSize, fmtShortDate } from "$lib/modFormat";
  import type { CategoryDto, CharacterSummary, ModDto } from "$lib/api";
  import ModPreview from "./ModPreview.svelte";
  import TagLine from "./TagLine.svelte";
  import Toggle from "./Toggle.svelte";
  import CategoryMenu from "./CategoryMenu.svelte";
  import {
    IconGrip,
    IconStar,
    IconFolderOpen,
    IconPencil,
    IconTrash,
  } from "$lib/components/icons";

  let {
    mod,
    categories,
    character = undefined,
    selected = false,
    checked = false,
    isMultiSelectMode = false,
    dragPreview = false,
    dragPlaceholder = false,
    mutationLocked = false,
    pending = false,
    disabledReason = "",
    ontoggle,
    ontogglefavorite,
    onrename,
    onuninstall,
    onopen,
    onmove,
    onselect,
    oncheck,
    onmenu,
    onstartdrag,
  }: {
    mod: ModDto;
    categories: CategoryDto[];
    /** 所属角色：用于预览背景色调 */
    character?: CharacterSummary;
    selected?: boolean;
    checked?: boolean;
    isMultiSelectMode?: boolean;
    dragPreview?: boolean;
    dragPlaceholder?: boolean;
    mutationLocked?: boolean;
    /** 开关提交中：禁止重复提交 */
    pending?: boolean;
    /** 开关禁用原因（与后端一致），作为 title 提示 */
    disabledReason?: string;
    ontoggle: (next: boolean) => void;
    ontogglefavorite?: () => void;
    onrename: (name: string) => Promise<boolean>;
    onuninstall: () => Promise<void>;
    onopen: () => void;
    onmove: (categoryId: number | null) => void;
    onselect?: (e: MouseEvent | KeyboardEvent) => void;
    oncheck?: (checked: boolean) => void;
    onmenu?: (e: MouseEvent, mod: ModDto) => void;
    onstartdrag?: (e: PointerEvent, mod: ModDto) => void;
  } = $props();

  let renaming = $state(false);
  let draft = $state("");
  let confirming = $state(false);
  let busy = $state(false);
  let cancelled = $state(false);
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

  function startRename() {
    if (mutationLocked) return;
    draft = mod.name;
    renaming = true;
  }

  async function commitRename() {
    if (cancelled) {
      cancelled = false;
      return;
    }
    const v = draft.trim();
    if (!v || v === mod.name || busy) {
      renaming = false;
      return;
    }
    busy = true;
    try {
      const ok = await onrename(v);
      if (ok) renaming = false;
    } finally {
      busy = false;
    }
  }

  async function confirmUninstall() {
    if (busy || mutationLocked) return;
    busy = true;
    try {
      await onuninstall();
    } finally {
      busy = false;
      confirming = false;
    }
  }

  function focusOn(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  function onRowKeydown(e: KeyboardEvent) {
    if (renaming || confirming || e.isComposing || e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, [role='switch']")) return;
    if (e.key === " ") {
      e.preventDefault();
      if (!switchDisabled && !pending) ontoggle(!mod.enabled);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onselect?.(e);
    }
  }

  function onRowClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, [role='switch'], [role='menu']")) return;
    onselect?.(e);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  role="listitem"
  tabindex={dragPreview || dragPlaceholder ? -1 : 0}
  aria-hidden={dragPreview || dragPlaceholder || undefined}
  data-mod-id={mod.id}
  aria-label={mod.name}
  class="lm-modrow group"
  class:lm-selected={selected && !dragPreview && !dragPlaceholder}
  class:lm-checked={checked}
  class:drag-placeholder={dragPlaceholder}
  class:drag-preview={dragPreview}
  onclick={onRowClick}
  ondblclick={(e) => {
    if (sourceOffline || renaming || confirming || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if ((e.target as Element).closest("button:not(.lm-choose), input, [role='switch'], [role='menu']")) return;
    onopen();
  }}
  onkeydown={onRowKeydown}
  oncontextmenu={(e) => {
    if (onmenu) {
      e.preventDefault();
      e.stopPropagation();
      onmenu(e, mod);
    }
  }}
>
  {#if confirming}
    <div class="lm-row-confirm">
      <p>
        {isExternal ? "确认断开" : "确认卸载"} <span class="font-medium">{mod.name}</span>？{isExternal ? "源文件不会被删除" : "文件将移入回收站"}
      </p>
      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          class="lm-outline"
          onclick={() => (confirming = false)}
        >
          取消
        </button>
        <button
          type="button"
          class="lm-solid"
          disabled={busy}
          onclick={confirmUninstall}
        >
          {isExternal ? "确认断开" : "确认卸载"}
        </button>
      </div>
    </div>
  {:else}
    {#snippet preview()}
      <ModPreview
        thumb={mod.thumb}
        name={mod.name}
        characterImage={character?.image}
        external={isExternal}
        compact
      />
    {/snippet}
    {#if renaming}
      <div class="lm-choose flex items-center">
        {@render preview()}
        <input
          bind:value={draft}
          aria-label={`新名字 ${mod.name}`}
          class="lm-field"
          style="height: 30px; padding: 0 9px; font-size: 13px"
          onkeydown={(e) => {
            if (e.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              void commitRename();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelled = true;
              renaming = false;
            }
          }}
          onblur={commitRename}
          use:focusOn
        />
      </div>
    {:else}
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
        {@render preview()}
        <div class="lm-rowtext">
          <div>
            {#if mod.is_favorite}<span class="lm-row-star"><IconStar size={14} filled /></span>{/if}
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
          <small class="row-meta" title={`${fmtSize(mod.size_bytes)} · ${mod.file_count < 0 ? "—" : mod.file_count} 个文件`}>
            <span>{fmtSize(mod.size_bytes)} · {mod.file_count < 0 ? "—" : mod.file_count} 个文件 · {fmtShortDate(mod.installed_at)}</span>
            <TagLine id={mod.id} />
          </small>
          {#if mod.note}
            <small class="lm-rownote" title={`备注：${mod.note}`}>备注：{mod.note}</small>
          {/if}
        </div>
      </button>
    {/if}

    {#if !renaming && !dragPreview}
      <!-- 多选 -->
      <button
        type="button"
        class="lm-checkmod"
        class:lm-rowcheck-on={checked || isMultiSelectMode}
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

      <div class="lm-rowactions">
        <!-- 拖拽手柄 -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="lm-rowbtn cursor-grab active:cursor-grabbing touch-none"
          title="按住拖拽排序"
          aria-label="拖拽手柄"
          role="button"
          tabindex="-1"
          onpointerdown={(e) => {
            e.stopPropagation();
            onstartdrag?.(e, mod);
          }}
        >
          <IconGrip size={14} />
        </div>

        <!-- 喜爱/置顶 -->
        <button
          type="button"
          class="lm-rowbtn"
          class:lm-rowfav-on={mod.is_favorite}
          aria-pressed={Boolean(mod.is_favorite)}
          aria-label={mod.is_favorite ? "取消喜爱" : "标为喜爱"}
          title={mod.is_favorite ? "已设为喜爱（置顶）" : "标为喜爱（置顶）"}
          onclick={(e) => {
            e.stopPropagation();
            ontogglefavorite?.();
          }}
        >
          <IconStar size={14} filled={Boolean(mod.is_favorite)} />
        </button>

        <button
          type="button"
          class="lm-rowbtn"
          aria-label={`打开目录 ${mod.name}`}
          title={sourceOffline ? "外部源目录当前不可访问" : "打开目录"}
          disabled={sourceOffline}
          onclick={(e) => {
            e.stopPropagation();
            onopen();
          }}
        >
          <IconFolderOpen size={14} />
        </button>
        <button
          type="button"
          class="lm-rowbtn"
          aria-label={`重命名 ${mod.name}`}
          title={mutationLocked ? "游戏运行期间暂不支持重命名" : "重命名"}
          disabled={mutationLocked}
          onclick={(e) => {
            e.stopPropagation();
            startRename();
          }}
        >
          <IconPencil size={14} />
        </button>
        <CategoryMenu
          {categories}
          current={mod.category_id}
          label={`移到分类 ${mod.name}`}
          onpick={onmove}
        />
        <button
          type="button"
          class="lm-rowbtn lm-rowdanger"
          aria-label={`${isExternal ? "断开连接" : "卸载"} ${mod.name}`}
          title={mutationLocked ? `游戏运行期间暂不支持${isExternal ? "断开连接" : "卸载"}` : (isExternal ? "断开连接（不删除源文件）" : "卸载")}
          disabled={mutationLocked}
          onclick={(e) => {
            e.stopPropagation();
            confirming = true;
          }}
        >
          <IconTrash size={14} />
        </button>
      </div>
    {/if}

    <Toggle
      checked={mod.enabled}
      disabled={switchDisabled}
      pending={pending}
      title={switchTitle}
      ariaLabel={`启用 ${mod.name}`}
      onchange={(next) => ontoggle(next)}
    />
  {/if}
</div>

<style>
  .drag-placeholder, .drag-preview { pointer-events: none; transition: none; }
  .drag-placeholder { visibility: hidden; }
  .drag-preview {
    height: 100%;
    overflow: hidden;
    background: var(--lm-panel);
    box-shadow: 0 0 0 1.5px var(--lm-accent), var(--lm-shadow);
  }
  .lm-rowtext > .row-meta { display: flex; align-items: center; }
  .row-meta > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  /* 日期、文件数位数不同也从同一列起排标签，窄分栏按可用空间压缩。 */
  .row-meta > span:first-child:not(:last-child) { flex: 0 0 min(164px, 56%); }
  .lm-row-confirm {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    padding: 10px;
    border-radius: inherit;
    background: color-mix(in srgb, var(--lm-bad) 6%, transparent);
  }
  .lm-row-confirm p { overflow-wrap: anywhere; color: var(--lm-ink); }
  .lm-row-confirm > div { margin-left: auto; }
  .lm-rowtext { flex: 1; }
  .lm-row-star { color: var(--lm-warn); }
  .lm-rownote { color: var(--lm-quiet); }
  .lm-checkmod, .lm-rowactions {
    position: absolute;
    opacity: 0;
    pointer-events: none;
    transition: opacity .14s;
  }
  .lm-checkmod {
    left: 8px;
    top: 8px;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    border: 1px solid var(--lm-control-border);
    background: var(--lm-raise);
    box-shadow: 0 2px 6px #07142424;
  }
  .lm-checkmod[aria-pressed=true] {
    color: var(--lm-on);
    border-color: var(--lm-accent);
    background: var(--lm-accent);
  }
  .lm-rowactions {
    right: 58px;
    top: calc(50% - 16px);
    display: flex;
    align-items: center;
    gap: 2px;
    height: 32px;
  }
  .lm-modrow:is(:hover, :focus-within) :is(.lm-checkmod, .lm-rowactions),
  .lm-checkmod.lm-rowcheck-on {
    opacity: 1;
    pointer-events: auto;
  }
  .lm-modrow:has(.lm-rowactions):is(:hover, :focus-within) .lm-choose {
    padding-right: 190px;
  }
  .lm-rowbtn, .lm-rowactions :global(.lm-icon) {
    width: 28px;
    height: 28px;
    border-radius: var(--lm-r);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--lm-sub);
    flex: none;
  }
  .lm-rowbtn:hover:not(:disabled) {
    background: var(--lm-hover);
    color: var(--lm-ink);
  }
  .lm-rowbtn.lm-rowfav-on { color: var(--lm-warn); }
  .lm-rowbtn.lm-rowdanger:hover:not(:disabled) { color: var(--lm-bad); }
  @container (max-width: 520px) {
    /* 详情栏展开后将操作放在第二行，标题和开关始终可见。 */
    .lm-modrow:has(.lm-rowactions):is(:hover, :focus-within) .lm-choose { padding-right: 0; }
    /* 操作区必须完全位于行中线以下，避免悬停时截走原本落在标题区的单击。 */
    .lm-rowactions { top: auto; bottom: 6px; height: 28px; }
    .lm-modrow:has(.lm-rowactions):is(:hover, :focus-within) .lm-rowtext > small { visibility: hidden; }
    .lm-rowtext { min-height: 56px; }
  }
  @container (max-width: 320px) {
    .lm-rowactions { right: 53px; gap: 0; }
    .lm-rowbtn, .lm-rowactions :global(.lm-icon) { width: 26px; }
  }
</style>
