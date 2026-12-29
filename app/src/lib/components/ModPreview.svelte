<script lang="ts">
  import { portraitSpec } from "$lib/portraits";
  import { IconFolder, IconLink } from "$lib/components/icons";

  let {
    thumb,
    name,
    characterImage,
    external,
    compact = false,
    onzoom,
  }: {
    thumb: string | null;
    name: string;
    characterImage?: string | null;
    external: boolean;
    compact?: boolean;
    onzoom?: () => void;
  } = $props();

  // 记住出错的 URL，刷新封面时允许新图重试。
  let failedThumb = $state<string | null>(null);
  const available = $derived(thumb && thumb !== failedThumb);
  const tone = $derived(portraitSpec(characterImage).tone);
</script>

{#snippet artwork()}
  <div
    class="lm-art"
    class:lm-art-small={compact}
    class:lm-noart={!available}
    class:lm-info-noart={onzoom && !available}
    style:--lm-tone={tone}
  >
    {#if available && thumb}
      {#key thumb}
        <img
          src={thumb}
          alt={onzoom ? name : ""}
          draggable="false"
          decoding="async"
          loading={onzoom ? "eager" : "lazy"}
          onerror={(event) => (failedThumb = event.currentTarget.getAttribute("src"))}
        />
      {/key}
    {:else}
      <span class="lm-art-symbol" aria-hidden="true">
        {#if external}<IconLink />{:else}<IconFolder />{/if}
      </span>
      <span class="lm-art-label">暂无预览图</span>
    {/if}
  </div>
{/snippet}

{#if onzoom && available}
  <button type="button" class="lm-zoom" aria-label="放大预览" title="放大预览" onclick={onzoom}>
    {@render artwork()}
    <svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" aria-hidden="true">
      <path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5" />
    </svg>
  </button>
{:else}
  {@render artwork()}
{/if}

<style>
  .lm-art {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    width: 100%;
    aspect-ratio: 16 / 9;
    gap: 8px;
    color: var(--lm-sub);
    font-size: 12px;
    background: var(--lm-inset);
  }
  .lm-noart {
    background: linear-gradient(155deg, color-mix(in srgb, var(--lm-tone) 10%, var(--lm-inset)), var(--lm-inset));
    box-shadow: inset 0 0 0 1px var(--lm-line);
  }
  .lm-art img {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
    object-fit: contain;
  }
  .lm-art-symbol {
    display: grid;
    place-items: center;
    color: var(--lm-sub);
  }
  .lm-art-symbol :global(svg) { width: 30px; height: 30px; }
  .lm-art-small .lm-art-symbol :global(svg) { width: 21px; height: 21px; }
  .lm-art-small {
    width: 56px;
    flex: none;
    aspect-ratio: 1;
    border-radius: var(--lm-r);
  }
  .lm-art-small .lm-art-label { display: none; }
  .lm-info-noart, .lm-zoom { margin-bottom: 16px; border-radius: var(--lm-card-radius); }
  .lm-info-noart { aspect-ratio: 2.55; min-height: 88px; }
  .lm-zoom { display: block; position: relative; width: 100%; overflow: hidden; cursor: zoom-in; }
  .lm-zoom > svg {
    position: absolute;
    bottom: 10px;
    right: 10px;
    width: 28px;
    height: 28px;
    padding: 5px;
    border-radius: 50%;
    background: #121319ba;
    color: white;
    transition: background-color .18s;
  }
  .lm-zoom:hover > svg { background: #121319; }
  .lm-zoom:focus-visible { outline-offset: 2px; }
  @container (max-width: 490px) {
    .lm-art-small { width: 44px; }
  }
</style>
