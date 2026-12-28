<script lang="ts">
  import type { CategoryDto, ModDto } from "$lib/api";
  import {
    filterMods,
    sortMods,
    type EnabledFilter,
    type ModSort,
  } from "$lib/view";
  import ModCard from "./ModCard.svelte";
  import { cardNavigation } from "$lib/gridNavigation";
  import InlineNotice from "./InlineNotice.svelte";
  import EmptyState from "./EmptyState.svelte";

  let {
    mods,
    categories,
    sort = $bindable("recent"),
    query = $bindable(),
    enabledFilter = $bindable("all"),
    catLabelOf,
    gameRunning = false,
    mutationLocked = false,
    ontoggle,
    onrename,
    onuninstall,
    onopen,
    onmove,
    onmenu,
  }: {
    mods: ModDto[];
    categories: CategoryDto[];
    sort?: ModSort;
    query: string;
    enabledFilter: EnabledFilter;
    catLabelOf: (m: ModDto) => string;
    gameRunning?: boolean;
    mutationLocked?: boolean;
    ontoggle: (m: ModDto, next: boolean) => void;
    onrename: (m: ModDto, name: string) => Promise<boolean>;
    onuninstall: (m: ModDto) => Promise<void>;
    onopen: (m: ModDto) => void;
    onmove: (m: ModDto, categoryId: number | null) => void;
    onmenu?: (e: MouseEvent, m: ModDto) => void;
  } = $props();

  let shown = $derived(sortMods(filterMods(mods, query, enabledFilter), sort));
  let locked = $derived(gameRunning || mutationLocked);
  let offlineCount = $derived(
    mods.filter((m) => m.storage_kind === "external" && m.source_available === false).length,
  );

  const filterOptions: [EnabledFilter, string][] = [
    ["all", "全部"],
    ["on", "已启用"],
    ["off", "未启用"],
  ];
</script>

<div class="flex flex-col flex-1 min-h-0">
  {#if offlineCount > 0}
    <div class="lm-notices">
      <InlineNotice
        tone="warn"
        title={`${offlineCount} 个外部 Mod 的源目录不可用`}
        detail="恢复源目录或盘符后，才能再次启用或打开这些 Mod。"
      />
    </div>
  {/if}
  <div class="lm-filters" role="group" aria-label="Mod 状态筛选">
    <div class="lm-elements">
      {#each filterOptions as [value, label] (value)}
        <button
          type="button"
          class="lm-el"
          aria-pressed={enabledFilter === value}
          onclick={() => (enabledFilter = value)}
        >
          {label}
        </button>
      {/each}
    </div>
    <small>{shown.length} / {mods.length}</small>
  </div>

  <div class="lm-scroll lm-modscroll">
    {#if shown.length > 0}
      <div class="lm-gallery" role="list" use:cardNavigation={".lm-modcard"}>
        {#each shown as m (m.id)}
          <ModCard
            mod={m}
            {categories}
            catLabel={catLabelOf(m)}
            mutationLocked={locked}
            ontoggle={(next) => ontoggle(m, next)}
            onrename={(name) => onrename(m, name)}
            onuninstall={() => onuninstall(m)}
            onopen={() => onopen(m)}
            onmove={(cid) => onmove(m, cid)}
            {onmenu}
          />
        {/each}
      </div>
    {:else}
      <EmptyState
        title={mods.length === 0 ? "暂无 Mod" : "没有匹配的 Mod"}
        description={mods.length === 0
          ? (locked ? "退出游戏后即可导入。" : "将 .zip、.7z 或 .rar 压缩包拖入窗口即可安装至此分类。")
          : "请尝试调整上方筛选状态或搜索关键词"}
        variant={mods.length === 0 ? "lian" : "lookup"}
      >
        {#if mods.length > 0}
          <button
            type="button"
            class="lm-outline"
            onclick={() => {
              query = "";
              enabledFilter = "all";
            }}
          >清除筛选</button>
        {/if}
      </EmptyState>
    {/if}
  </div>
</div>
