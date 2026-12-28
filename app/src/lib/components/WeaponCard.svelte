<script lang="ts">
  import type { WeaponSummary } from "$lib/api";
  import LibraryCardBody from "./LibraryCardBody.svelte";
  import { portraitVars } from "$lib/portraits";
  import { weaponTypeLabel } from "$lib/elements";

  let {
    weapon,
    warnMultipleEnabled = true,
    onclick,
  }: {
    weapon: WeaponSummary;
    warnMultipleEnabled?: boolean;
    onclick: () => void;
  } = $props();

  const typeText = $derived(
    weapon.internal_name === "others" ? "" : weaponTypeLabel(weapon.weapon_type),
  );
  const rarityText = $derived(weapon.rarity ? `${weapon.rarity}★` : "");
  const badges = $derived([typeText, rarityText].filter(Boolean).join(" · "));
</script>

<article class="lm-character lm-weapon" style={portraitVars(weapon.image)}>
  <LibraryCardBody
    entry={weapon}
    game="genshin"
    kind="weapon"
    descriptor={badges}
    {warnMultipleEnabled}
    {onclick}
  >
    {#if badges}
      <span class="lm-weaponbadge">{badges}</span>
    {/if}
  </LibraryCardBody>
</article>

<style>
  .lm-weapon :global(.lm-portrait) {
    background: radial-gradient(
      circle at 50% 42%,
      color-mix(in srgb, var(--lm-accent) 16%, var(--lm-panel)),
      var(--lm-panel) 78%
    );
  }
  .lm-weapon :global(.lm-portrait img) {
    object-fit: contain;
    transform: none;
    padding: 12px;
  }
  :global(.lm-grid-compact) .lm-weapon :global(.lm-portrait img) {
    padding: 3px;
  }
  .lm-weaponbadge {
    position: absolute;
    left: 8px;
    top: 8px;
    z-index: 1;
    padding: 2px 7px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--lm-panel) 84%, transparent);
    border: 1px solid var(--lm-line);
    color: var(--lm-ink);
    font-size: 11px;
    font-weight: 600;
    line-height: 1.45;
  }
  :global(.lm-grid-compact) .lm-weaponbadge {
    position: static;
    grid-column: 2;
    grid-row: 2;
    background: none;
    border: 0;
    color: var(--lm-sub);
    padding: 0;
    font-weight: 400;
  }
</style>
