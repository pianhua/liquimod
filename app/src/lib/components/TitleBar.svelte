<script lang="ts">
  import { onMount } from "svelte";
  import { isTauri } from "$lib/api";
  import { IconSidebar, IconSun, IconMoon, IconRefresh, IconSearch, IconMonitor } from "$lib/components/icons";
  import SearchBar from "./SearchBar.svelte";
  import lockupDark from "$lib/assets/brand/lockup-on-dark.svg?url";
  import lockupLight from "$lib/assets/brand/lockup-on-light.svg?url";

  let {
    query = $bindable(""),
    searchVisible = true,
    searchPlaceholder = "搜索角色",
    canBack = false,
    canForward = false,
    onback,
    onforward,
    onabout,
    onsearch,
    collapsed = false,
    ontogglesidebar,
    theme = "dark",
    themePending = false,
    ontoggletheme,
    gameRunning = false,
    onreload,
    onquick,
    onmaximizedchange = () => {},
  }: {
    query?: string;
    searchVisible?: boolean;
    searchPlaceholder?: string;
    canBack?: boolean;
    canForward?: boolean;
    onback?: () => void;
    onforward?: () => void;
    onabout?: () => void;
    onsearch?: () => void;
    collapsed?: boolean;
    ontogglesidebar?: () => void;
    theme?: "light" | "dark";
    themePending?: boolean;
    ontoggletheme?: () => void;
    gameRunning?: boolean;
    onreload?: () => void;
    onquick?: () => void;
    onmaximizedchange?: (maximized: boolean) => void;
  } = $props();

  let maximized = $state(false);
  let unlistenResize: (() => void) | null = null;

  onMount(() => {
    let disposed = false;
    if (!isTauri()) return;

    void (async () => {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      if (disposed) return;

      const win = getCurrentWindow();
      const syncMaximized = async () => {
        const next = await win.isMaximized();
        if (!disposed) {
          maximized = next;
          onmaximizedchange(next);
        }
      };

      await syncMaximized();
      if (!disposed) {
        unlistenResize = await win.onResized(() => void syncMaximized());
      }
    })();

    return () => {
      disposed = true;
      unlistenResize?.();
      unlistenResize = null;
    };
  });

  async function act(action: "minimize" | "toggleMaximize" | "close") {
    if (!isTauri()) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    await win[action]();
    if (action === "toggleMaximize") {
      maximized = await win.isMaximized();
      onmaximizedchange(maximized);
    }
  }

  /** 双击空白区域最大化；按钮、输入框、菜单不触发。 */
  function handleDblClick(e: MouseEvent) {
    const t = e.target as HTMLElement | null;
    if (t?.closest("button, input, label, a, [role='button'], [role='menu']")) return;
    void act("toggleMaximize");
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<header class="lm-bar" data-tauri-drag-region="deep" ondblclick={handleDblClick}>
  <div class="lm-brand" data-tauri-drag-region="false">
    <button
      type="button"
      class="lm-brandButton"
      aria-label="关于 LiquiMod"
      title="关于 LiquiMod"
      onclick={() => onabout?.()}
    >
      <img alt="LiquiMod" src={theme === "light" ? lockupLight : lockupDark} draggable="false" />
    </button>
    <button
      type="button"
      class="lm-icon"
      aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
      title={collapsed ? "展开侧栏" : "收起侧栏"}
      onclick={() => ontogglesidebar?.()}
    >
      <IconSidebar />
    </button>
  </div>

  <div class="lm-barbody">
    <div class="lm-history" data-tauri-drag-region="false">
      <button type="button" class="lm-icon" aria-label="后退" title="后退" disabled={!canBack} onclick={() => onback?.()}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M15 18l-6-6 6-6" />
        </svg>
      </button>
      <button type="button" class="lm-icon" aria-label="前进" title="前进" disabled={!canForward} onclick={() => onforward?.()}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M9 18l6-6-6-6" />
        </svg>
      </button>
    </div>

    {#if searchVisible}
      <SearchBar bind:value={query} placeholder={searchPlaceholder} />
    {/if}

    <div class="lm-right" data-tauri-drag-region="false">
      <div class="lm-utilities">
        {#if onsearch}
          <button
            type="button"
            class="lm-plain lm-search-all"
            aria-label="全局搜索 Ctrl K"
            title="全局搜索与快捷操作 · Ctrl K"
            aria-haspopup="dialog"
            aria-keyshortcuts="Control+k"
            onclick={onsearch}
          >
            <IconSearch />
            <span>全局搜索</span>
            <kbd>Ctrl K</kbd>
          </button>
        {/if}
        {#if onquick}
          <button type="button" class="lm-icon" aria-label="打开置顶小窗" title="打开置顶小窗" onclick={onquick}>
            <IconMonitor />
          </button>
        {/if}
        {#if gameRunning}
          <button type="button" class="lm-hot" aria-label="手动热重载 F10" aria-keyshortcuts="F10" title="手动热重载 F10" onclick={() => onreload?.()}>
            <IconRefresh />
            热重载 <kbd>F10</kbd>
          </button>
        {/if}
        <button
          type="button"
          class="lm-icon"
          aria-label="切换明暗主题"
          title="切换明暗主题"
          aria-disabled={themePending}
          onclick={() => !themePending && ontoggletheme?.()}
        >
          {#if theme === "dark"}<IconSun />{:else}<IconMoon />{/if}
        </button>
      </div>
      <span class="lm-vline" aria-hidden="true"></span>
      <button type="button" aria-label="最小化" title="最小化" onclick={() => act("minimize")}>
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.15" aria-hidden="true">
          <path d="M1.5 6h9" />
        </svg>
      </button>
      <button
        type="button"
        aria-label={maximized ? "还原" : "最大化"}
        title={maximized ? "还原" : "最大化"}
        onclick={() => act("toggleMaximize")}
      >
        {#if maximized}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 20h13V7H4zM8 4h12v12" />
          </svg>
        {:else}
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true">
            <rect x="2" y="2" width="8" height="8" rx="1" />
          </svg>
        {/if}
      </button>
      <button type="button" class="lm-exit" aria-label="关闭" title="关闭" onclick={() => act("close")}>
        <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.15" aria-hidden="true">
          <path d="M2 2l8 8M10 2l-8 8" />
        </svg>
      </button>
    </div>
  </div>
</header>
