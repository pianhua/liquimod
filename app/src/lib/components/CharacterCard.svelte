<script lang="ts">
  import { tick } from "svelte";
  import { rememberFavoriteFocus } from "$lib/gridNavigation";
  import type { GameId } from "$lib/games";
  import type { CharacterSummary } from "$lib/api";
  import LibraryCardBody from "./LibraryCardBody.svelte";
  import { IconUser } from "./icons";
  import { portraitVars } from "$lib/portraits";
  import { elementDefinition } from "$lib/elements";

  let {
    character,
    textCards = false,
    game = "hsr",
    warnMultipleEnabled = true,
    onclick,
    onmenu,
    favoritePending = false,
    ontogglefavorite,
  }: {
    character: CharacterSummary;
    textCards?: boolean;
    /** 当前游戏：影响立绘目录与元素名解析 */
    game?: GameId;
    warnMultipleEnabled?: boolean;
    onclick: () => void;
    onmenu?: (e: MouseEvent, character: CharacterSummary) => void;
    favoritePending?: boolean;
    ontogglefavorite?: (character: CharacterSummary) => void | Promise<void>;
  } = $props();

  const element = $derived(elementDefinition(character.element, game));

  async function handleFavoriteClick(e: MouseEvent & { currentTarget: HTMLButtonElement }) {
    e.preventDefault();
    e.stopPropagation();
    const restore = e.detail === 0 ? rememberFavoriteFocus(e.currentTarget) : undefined;
    try {
      await ontogglefavorite?.(character);
    } finally {
      if (restore) {
        await tick();
        restore();
      }
    }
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
  {#if textCards}
    <button type="button" class="lm-cardbody lm-catalog-entry"
      data-nav-id={"char:" + character.internal_name}
      title={character.display_name + " · " + character.internal_name + " · " + (element?.label ?? "通用")}
      {onclick}>
      <span class="catalog-mark" aria-hidden="true" style:--tone={element?.color ?? "var(--lm-quiet)"}>
        {#if element?.path}
          <svg viewBox="0 0 24 24" fill="currentColor"><path d={element.path} /></svg>
        {:else}
          <IconUser size={20} />
        {/if}
      </span>
      <span class="catalog-label"><b>{character.display_name}</b><small>{character.internal_name}</small></span>
      <small class:lm-enabled={character.enabled > 0} class:lm-warning={warnMultipleEnabled && character.enabled > 1}
        title={`已启用 ${character.enabled} 个，共 ${character.total} 个 Mod`}>
        {character.total ? character.enabled + " / " + character.total : "—"}
      </small>
    </button>
  {:else}
    <LibraryCardBody
      entry={character}
      {game}
      descriptor={element?.label ?? character.element}
      {warnMultipleEnabled}
      {onclick}
    >
      {#if element?.path}
        <span class="lm-affinity" aria-hidden="true" style:color={element.color}>
          <svg viewBox="0 0 24 24" fill="currentColor"><path d={element.path} /></svg>
        </span>
      {/if}
    </LibraryCardBody>
  {/if}

  <button
    type="button"
    class="lm-favorite"
    class:lm-liked={!!character.is_favorite}
    disabled={favoritePending}
    aria-busy={favoritePending}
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
