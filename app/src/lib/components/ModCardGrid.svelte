<script lang="ts">
  import { tick } from "svelte";
  import { currentTags } from "$lib/tagStore.svelte";
  import { emptyConditions, type ModConditions } from "$lib/tags";
  import type { CategoryDto, ModDto } from "$lib/api";
  import {
    filterMods,
    sortMods,
    type EnabledFilter,
    type ModSort,
  } from "$lib/view";
  import ModCard from "./ModCard.svelte";
  import ModFilterBar from "./ModFilterBar.svelte";
  import { cardNavigation, rememberModFocus } from "$lib/gridNavigation";
  import InlineNotice from "./InlineNotice.svelte";
  import EmptyState from "./EmptyState.svelte";

  let {
    mods,
    categories,
    sort = $bindable("recent"),
    query = $bindable(),
    enabledFilter = $bindable("all"),
    conditions = $bindable(emptyConditions()),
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
    conditions?: ModConditions;
    catLabelOf: (m: ModDto) => string;
    gameRunning?: boolean;
    mutationLocked?: boolean;
    ontoggle: (m: ModDto, next: boolean) => void | Promise<void>;
    onrename: (m: ModDto, name: string) => Promise<boolean>;
    onuninstall: (m: ModDto) => Promise<void>;
    onopen: (m: ModDto) => void;
    onmove: (m: ModDto, categoryId: number | null) => void;
    onmenu?: (e: MouseEvent, m: ModDto) => void;
  } = $props();

  const tagStore = currentTags();
  let shown = $derived(sortMods(filterMods(mods, query, enabledFilter, conditions, tagStore?.byMod), sort));
  let locked = $derived(gameRunning || mutationLocked);
  let offlineCount = $derived(
    mods.filter((m) => m.storage_kind === "external" && m.source_available === false).length,
  );

  let container: HTMLDivElement;

  async function locateMod(id: number) {
    await tick();
    const card = container?.querySelector<HTMLElement>(`[data-mod-id="${id}"]`);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }

  async function toggleMod(mod: ModDto, enabled: boolean) {
    const restore = rememberModFocus(container, mod.id);
    try {
      await ontoggle(mod, enabled);
    } finally {
      await tick();
      restore?.();
    }
  }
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
  <ModFilterBar {mods} {shown} {sort} bind:query bind:enabledFilter bind:conditions onlocate={locateMod}
    onedittags={tagStore ? () => tagStore.openEdit(shown) : undefined} />

  <div class="lm-scroll lm-modscroll" bind:this={container}>
    {#if shown.length > 0}
      <div class="lm-gallery" role="list" use:cardNavigation={".lm-modcard"}>
        {#each shown as m (m.id)}
          <ModCard
            mod={m}
            {categories}
            catLabel={catLabelOf(m)}
            mutationLocked={locked}
            ontoggle={(next) => toggleMod(m, next)}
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
              conditions = emptyConditions();
              if (shown.length) void locateMod(shown[0].id);
            }}
          >清除筛选</button>
        {/if}
      </EmptyState>
    {/if}
  </div>
</div>
