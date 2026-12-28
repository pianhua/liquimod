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
    --tint: color-mix(in srgb, var(--lm-tone) 15%, var(--lm-inset));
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
    background: radial-gradient(ellipse at 54% 65%, var(--tint), var(--lm-inset));
  }
  .lm-art img {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
    object-fit: contain;
  }
  .lm-noart {
    background:
      radial-gradient(ellipse at 50% 100%, var(--lm-sea-glow), transparent 72%),
      linear-gradient(120deg, var(--tint), var(--lm-inset));
  }
  .lm-noart:not(.lm-art-small)::before {
    content: "";
    position: absolute;
    inset: -20% -10%;
    background: url("../assets/brand/tideline.svg") center 72% / auto 60% no-repeat;
    opacity: .28;
  }
  .lm-art-symbol {
    position: relative;
    display: grid;
    place-items: center;
    height: 44px;
    width: 44px;
    background: color-mix(in srgb, var(--lm-panel) 75%, transparent);
    color: var(--lm-accent);
    border: 1px solid var(--lm-border);
    border-radius: 14px;
    box-shadow: var(--lm-card-shadow);
  }
  .lm-art-symbol :global(svg) { width: 23px; height: 23px; }
  .lm-art-label { position: relative; }
  .lm-art-small {
    width: 58px;
    flex: none;
    aspect-ratio: 1;
    border-radius: 11px;
  }
  .lm-art-small .lm-art-symbol { background: none; border: 0; box-shadow: none; }
  .lm-art-small .lm-art-label { display: none; }
  .lm-info-noart, .lm-zoom { margin-bottom: 16px; border-radius: 12px; }
  .lm-info-noart { aspect-ratio: 2.55; min-height: 88px; }
  .lm-zoom { display: block; position: relative; width: 100%; overflow: hidden; cursor: zoom-in; }
  .lm-zoom > svg {
    position: absolute;
    bottom: 10px;
    right: 10px;
    width: 28px;
    height: 28px;
    padding: 5px;
    border-radius: 8px;
    background: #071424bf;
    color: white;
    transition: background-color .18s;
  }
  .lm-zoom:hover > svg { background: #071424; }
  .lm-zoom:focus-visible { outline-offset: 2px; }
  @container (max-width: 490px) {
    .lm-art-small { width: 44px; }
  }
</style>
