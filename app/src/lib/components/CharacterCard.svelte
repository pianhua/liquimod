<script lang="ts">
  import {
    getCachedCharacterImage,
    portraitUrl,
    resolveCharacterImage,
    type CharacterSummary,
  } from "$lib/api";
  import { portraitVars } from "$lib/portraits";
  import { elementLabel } from "$lib/elements";
  import { IconAlertTriangle } from "$lib/components/icons";

  let {
    character,
    game = "hsr",
    warnMultipleEnabled = true,
    onclick,
    onmenu,
    ontogglefavorite,
  }: {
    character: CharacterSummary;
    /** 当前游戏：影响立绘目录与元素名解析 */
    game?: "hsr" | "genshin";
    warnMultipleEnabled?: boolean;
    onclick: () => void;
    onmenu?: (e: MouseEvent, character: CharacterSummary) => void;
    ontogglefavorite?: (character: CharacterSummary) => void;
  } = $props();

  let customSrc = $state<string | null>(null);
  let failed = $state(false);

  const imgName = $derived(character.image);
  const imageGame = $derived(game === "genshin" ? "Genshin" : "Honkai");
  const displaySrc = $derived(
    customSrc ||
      (imgName ? getCachedCharacterImage(imgName, imageGame) || portraitUrl(imgName, game) : ""),
  );

  $effect(() => {
    const name = imgName;
    let active = true;
    // 切换角色时不得残留旧图
    customSrc = null;
    failed = false;
    if (!name) return;
    resolveCharacterImage(name, imageGame).then((src) => {
      if (active && src) customSrc = src;
    });
    return () => {
      active = false;
    };
  });

  const warn = $derived(warnMultipleEnabled && character.enabled > 1);
  const info = $derived(
    character.total
      ? `已启用 ${character.enabled} 个，共 ${character.total} 个 Mod${warn ? "，多个 Mod 可能互相影响" : ""}`
      : "暂无 Mod",
  );
  const countClass = $derived(warn ? "lm-warning" : character.enabled ? "lm-enabled" : "");
  const cardLabel = $derived(
    [character.display_name, elementLabel(character.element), info].filter(Boolean).join(" · "),
  );

  function handleFavoriteClick(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    ontogglefavorite?.(character);
  }
</script>

<article
  class="lm-character"
  style={portraitVars(character.image)}
  oncontextmenu={(e) => {
    if (!onmenu) return;
    e.preventDefault();
    e.stopPropagation();
    onmenu(e, character);
  }}
>
  <button
    type="button"
    class="lm-cardbody"
    data-nav-id={"char:" + character.internal_name}
    aria-label={cardLabel}
    title={cardLabel}
    {onclick}
  >
    <div class="lm-portrait">
      {#if imgName && !failed}
        {#key imgName}
          <img
            src={displaySrc}
            alt=""
            draggable="false"
            loading="lazy"
            onerror={() => {
              if (customSrc) {
                customSrc = null;
              } else {
                failed = true;
              }
            }}
          />
        {/key}
      {:else}
        <span class="lm-noportrait" aria-hidden="true">{character.display_name.slice(0, 1)}</span>
      {/if}
    </div>
    <div class="lm-caption">
      <b>{character.display_name}</b>
      <span class="lm-count {countClass}" title={info}>
        {#if character.total}
          {#if warn}<IconAlertTriangle />{/if}
          <b>{character.enabled}</b><em>/</em>{character.total}
        {:else}
          —
        {/if}
      </span>
    </div>
  </button>

  <button
    type="button"
    class="lm-favorite"
    class:lm-liked={!!character.is_favorite}
    aria-pressed={!!character.is_favorite}
    aria-label={(character.is_favorite ? "取消收藏" : "收藏") + character.display_name}
    title={character.is_favorite ? "取消收藏" : "收藏"}
    onclick={handleFavoriteClick}
  >
    {#if character.is_favorite}
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 20.5s-7.4-4.8-9.5-9.2C.9 7.8 3.2 4.3 6.8 4.3c2.1 0 3.9 1.1 5.2 2.9 1.3-1.8 3.1-2.9 5.2-2.9 3.6 0 5.9 3.5 4.3 7-2.1 4.4-9.5 9.2-9.5 9.2Z" />
      </svg>
    {:else}
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 20s-7-4.6-9-8.8C1.5 8 3.6 4.8 7 4.8c2 0 3.7 1.1 5 2.7 1.3-1.6 3-2.7 5-2.7 3.4 0 5.5 3.2 4 6.4-2 4.2-9 8.8-9 8.8Z" />
      </svg>
    {/if}
  </button>
</article>

<style>
  .lm-noportrait {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    font-size: 28px;
    font-weight: 600;
    color: var(--lm-sub);
    opacity: 0.55;
  }
</style>
