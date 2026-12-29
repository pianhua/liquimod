<script module lang="ts">
  // 全部图鉴、搜索结果和选择器共享一个观察器。内层滚动区支持 scrollMargin 时预取约一行。
  const margins = { rootMargin: "200px 0px", scrollMargin: "200px 0px" };
  const waiting = new Map<Element, () => void>();
  let observer: IntersectionObserver | undefined;

  function stopObserving(node: Element) {
    if (!waiting.delete(node)) return;
    observer?.unobserve(node);
    if (!waiting.size) {
      observer?.disconnect();
      observer = undefined;
    }
  }

  function observe(node: Element, load: () => void) {
    if (typeof IntersectionObserver === "undefined") {
      load();
      return;
    }
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const show = waiting.get(entry.target);
        stopObserving(entry.target);
        show?.();
      }
    }, margins);
    waiting.set(node, load);
    observer.observe(node);
    return { destroy: () => stopObserving(node) };
  }
</script>

<script lang="ts">
  import type { GameId } from "$lib/games";
  import type { Snippet } from "svelte";
  import { getCachedCharacterImage, portraitRevision, portraitUrl, resolveCharacterImage, type AssetKind } from "$lib/api";

  let {
    image,
    game,
    kind = "character",
    eager = false,
    children,
  }: {
    image?: string | null;
    game: GameId;
    kind?: AssetKind;
    eager?: boolean;
    children: Snippet;
  } = $props();

  let custom = $state<string | null>(null);
  let failed = $state<string[]>([]);
  let nearby = $state(false);
  const builtIn = $derived(image ? portraitUrl(image, game, kind) : "");
  const source = $derived([custom, builtIn].find((url) => url && !failed.includes(url)));

  $effect.pre(() => {
    // 仅更换图片或同步图鉴时重试坏图，滚入视口时不能重复请求已失败的内置图。
    void builtIn;
    void $portraitRevision;
    failed = [];
  });

  $effect.pre(() => {
    void $portraitRevision;
    const filename = image;
    const cached = filename ? getCachedCharacterImage(filename, game, kind) : null;
    custom = cached;
    if (!filename || cached || (!eager && !nearby)) return;

    // 内置图先显示。切换对象后，异步返回的旧立绘不能覆盖当前对象。
    let active = true;
    void resolveCharacterImage(filename, game, kind).then((url) => {
      if (active) custom = url;
    });
    return () => {
      active = false;
    };
  });

  function watchImage(node: HTMLElement) {
    if (eager || nearby) return;
    return observe(node, () => (nearby = true));
  }

  function handleError(event: Event & { currentTarget: Element }) {
    // 静态图片可能在观察回调前 404，仍需尝试本地图鉴。
    nearby = true;
    const url = event.currentTarget.getAttribute("src");
    if (url) failed.push(url);
  }
</script>

{#if source}
  {#key source}
    <img use:watchImage src={source} alt="" draggable="false" decoding="async" loading={eager ? "eager" : "lazy"} onerror={handleError} />
  {/key}
{:else if image && !builtIn && !eager && !nearby}
  <!-- 仅有本地图鉴的游戏没有可观察的静态图片，先用占位内容触发可见范围检测。 -->
  <span class="portrait-placeholder" use:watchImage>{@render children()}</span>
{:else}
  {@render children()}
{/if}

<style>
  .portrait-placeholder { display: grid; place-items: center; width: 100%; height: 100%; }
</style>
