<script lang="ts">
  import {
    getCachedCharacterImage,
    portraitUrl,
    resolveCharacterImage,
    type WeaponSummary,
  } from "$lib/api";
  import { portraitVars } from "$lib/portraits";
  import { weaponTypeLabel } from "$lib/elements";
  import { IconAlertTriangle } from "$lib/components/icons";

  let {
    weapon,
    warnMultipleEnabled = true,
    onclick,
  }: {
    weapon: WeaponSummary;
    warnMultipleEnabled?: boolean;
    onclick: () => void;
  } = $props();

  let customSrc = $state<string | null>(null);
  let failed = $state(false);

  const imgName = $derived(weapon.image);
  const displaySrc = $derived(
    customSrc ||
      (imgName
        ? getCachedCharacterImage(imgName, "Genshin", "weapon") ||
          portraitUrl(imgName, "genshin", "weapon")
        : ""),
  );

  $effect(() => {
    const name = imgName;
    let active = true;
    customSrc = null;
    failed = false;
    if (!name) return;
    resolveCharacterImage(name, "Genshin", "weapon").then((src) => {
      if (active && src) customSrc = src;
    });
    return () => {
      active = false;
    };
  });

  const warn = $derived(warnMultipleEnabled && weapon.enabled > 1);
  const info = $derived(
    weapon.total
      ? `已启用 ${weapon.enabled} 个，共 ${weapon.total} 个 Mod${warn ? "，多个 Mod 可能互相影响" : ""}`
      : "暂无 Mod",
  );
  const countClass = $derived(warn ? "lm-warning" : weapon.enabled ? "lm-enabled" : "");
  const typeText = $derived(
    weapon.internal_name === "others" ? "" : weaponTypeLabel(weapon.weapon_type),
  );
  const rarityText = $derived(weapon.rarity ? `${weapon.rarity}★` : "");
  const badges = $derived([typeText, rarityText].filter(Boolean).join(" · "));
  const cardLabel = $derived(
    [weapon.display_name, badges, info].filter(Boolean).join(" · "),
  );
</script>

<article class="lm-character lm-weapon" style={portraitVars(weapon.image)}>
  <button
    type="button"
    class="lm-cardbody"
    data-nav-id={"weapon:" + weapon.internal_name}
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
        <span class="lm-noportrait" aria-hidden="true">{weapon.display_name.slice(0, 1)}</span>
      {/if}
      {#if badges}
        <span class="lm-weaponbadge">{badges}</span>
      {/if}
    </div>
    <div class="lm-caption">
      <b>{weapon.display_name}</b>
      <span class="lm-count {countClass}" title={info}>
        {#if weapon.total}
          {#if warn}<IconAlertTriangle />{/if}
          <b>{weapon.enabled}</b><em>/</em>{weapon.total}
        {:else}
          —
        {/if}
      </span>
    </div>
  </button>
</article>

<style>
  .lm-weapon .lm-portrait {
    background: radial-gradient(
      circle at 50% 42%,
      color-mix(in srgb, var(--lm-accent) 16%, var(--lm-panel)),
      var(--lm-panel) 78%
    );
  }
  .lm-weapon .lm-portrait img {
    object-fit: contain;
    transform: none;
    padding: 12px;
  }
  .lm-weapon:hover .lm-portrait img {
    scale: 1.04;
  }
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
    backdrop-filter: blur(6px);
  }
</style>
