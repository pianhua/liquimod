<script lang="ts">
  import type { GameId } from "$lib/games";
  import { animatePortrait, motionEnabled } from "$lib/glassMotion";
  import type { Snippet } from "svelte";
  import type { AssetKind, CharacterSummary, WeaponSummary } from "$lib/api";
  import { IconAlertTriangle, IconLayers, IconSword } from "./icons";
  import PortraitImage from "./PortraitImage.svelte";

  let {
    entry,
    game,
    kind = "character",
    descriptor,
    warnMultipleEnabled,
    onclick,
    children,
  }: {
    entry: CharacterSummary | WeaponSummary;
    game: GameId;
    kind?: AssetKind;
    descriptor?: string | null;
    warnMultipleEnabled: boolean;
    onclick: () => void;
    children?: Snippet;
  } = $props();

  let portrait: HTMLDivElement;

  function select() {
    if (!motionEnabled()) return onclick();
    const origin = portrait.getBoundingClientRect();
    onclick();
    void animatePortrait(origin);
  }

  const infoId = $props.id();
  const warn = $derived(warnMultipleEnabled && entry.enabled > 1);
  const info = $derived(
    entry.total
      ? `已启用 ${entry.enabled} 个，共 ${entry.total} 个 Mod${warn ? "，多个 Mod 可能互相影响" : ""}`
      : "暂无 Mod",
  );
  const countClass = $derived(warn ? "lm-warning" : entry.enabled ? "lm-enabled" : "");
  const cardLabel = $derived(
    [entry.display_name, descriptor, info].filter(Boolean).join(" · "),
  );
  const accessibleLabel = $derived([
    entry.display_name,
    entry.total ? `${entry.enabled}/${entry.total}` : "—",
    descriptor,
  ].filter(Boolean).join(" · "));
</script>

<button
  type="button"
  class="lm-cardbody"
  data-nav-id={(kind === "weapon" ? "weapon:" : "char:") + entry.internal_name}
  aria-label={accessibleLabel}
  aria-describedby={infoId}
  title={cardLabel}
  onclick={select}
>
  <div class="lm-portrait" bind:this={portrait}>
    <PortraitImage image={entry.image} {game} {kind}>
      <span class="lm-noportrait" aria-hidden="true">
        {#if kind === "weapon"}
          <IconSword />
        {:else if entry.internal_name.toLowerCase() === "others"}
          <IconLayers />
        {:else}
          {entry.display_name.slice(0, 1)}
        {/if}
      </span>
    </PortraitImage>
  </div>
  <div class="lm-caption">
    <b>{entry.display_name}</b>
    <span class="lm-count {countClass}" title={info}>
      {#if entry.total}
        {#if warn}<IconAlertTriangle />{/if}
        <b>{entry.enabled}</b><em>/</em>{entry.total}
      {:else}
        —
      {/if}
    </span>
  </div>
  {@render children?.()}
</button>
<span hidden id={infoId}>{info}</span>
