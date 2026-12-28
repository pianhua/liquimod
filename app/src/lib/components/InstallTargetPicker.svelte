<script lang="ts">
  import { filterCharacters, filterWeapons, type CategoryDto, type CharacterSummary, type WeaponSummary } from "$lib/api";
  import { cardNavigation } from "$lib/gridNavigation";
  import { weaponTypeLabel } from "$lib/elements";
  import { portraitVars } from "$lib/portraits";
  import { IconCheckCircle, IconClose, IconSearch, IconSword } from "./icons";
  import PortraitImage from "./PortraitImage.svelte";

  let {
    game,
    characters,
    weapons,
    categories,
    gameRunning,
    onconfirm,
  }: {
    game: "hsr" | "genshin";
    characters: CharacterSummary[];
    weapons: WeaponSummary[];
    categories: CategoryDto[];
    gameRunning: boolean;
    onconfirm: (target: string) => void;
  } = $props();

  let scope = $state<string | null>(null);
  let picked = $state<string | null>(null);
  let query = $state("");
  let search = $state<HTMLInputElement>();
  const fixed = $derived(categories.filter((c) => c.kind != null).sort((a, b) => a.ord - b.ord));
  const isWeapon = $derived(scope === "weapon");
  const label = $derived(isWeapon ? "武器" : "角色");
  const choices = $derived(isWeapon
    // “others”是图鉴中聚合未归属 Mod 的虚拟卡片。通用武器沿用原有的 weapon 目标。
    ? filterWeapons(weapons, query).filter((w) => w.internal_name !== "others")
    : filterCharacters(characters, query));
  const target = $derived(scope === "character" || isWeapon ? picked ?? (isWeapon ? "weapon" : null) : scope);
  const selectedName = $derived.by(() => {
    if (picked) {
      const items = isWeapon ? weapons : characters;
      return items.find((item) => item.internal_name === picked)?.display_name;
    }
    if (isWeapon) return "未归属武器 / 通用";
    return fixed.find((category) => category.kind === scope)?.name;
  });

  function changeScope(next: string | null) {
    if (scope === next) return;
    scope = next;
    picked = null;
    query = "";
  }

  function clearSearch() {
    query = "";
    search?.focus();
  }
</script>

<div class="target-picker">
  <div class="scopes" role="group" aria-label="安装分类">
    <button type="button" class="lm-outline" aria-pressed={scope === "character"} onclick={() => changeScope("character")}>角色</button>
    {#each fixed as category (category.id)}
      <button
        type="button"
        class="lm-outline"
        aria-pressed={scope === category.kind}
        onclick={() => changeScope(category.kind)}
      >{category.name}</button>
    {/each}
  </div>
  {#if scope === "character" || (isWeapon && weapons.length)}
    <div class="search">
      <IconSearch />
      <input
        bind:this={search}
        bind:value={query}
        type="search"
        placeholder={`搜索${label}…`}
        aria-label={`搜索${label}`}
        onkeydown={(event) => {
          if (event.isComposing || event.key !== "Escape" || !query) return;
          event.preventDefault();
          clearSearch();
        }}
      />
      {#if query}
        <button type="button" class="lm-icon" aria-label="清空目标搜索" onclick={clearSearch}><IconClose /></button>
      {/if}
      <span class="matches" role="status">{choices.length} {isWeapon ? "件" : "位"}</span>
    </div>
    <div class="choices" role="group" aria-label={`选择${label}`} use:cardNavigation={".choice"}>
      {#if isWeapon}
        <button type="button" class="choice" aria-pressed={picked === null} onclick={() => (picked = null)}>
          <span class="lm-avatar"><IconSword /></span>
          <span>未归属武器 / 通用</span>
        </button>
      {/if}
      {#each choices as item (item.internal_name)}
        <button
          type="button"
          class="choice"
          aria-pressed={picked === item.internal_name}
          title={isWeapon && "weapon_type" in item && item.weapon_type
            ? `${item.display_name} · ${weaponTypeLabel(item.weapon_type)}` : item.display_name}
          onclick={() => (picked = item.internal_name)}
        >
          <span class="lm-avatar" aria-hidden="true" style={portraitVars(item.image)}>
            <PortraitImage image={item.image} {game} kind={isWeapon ? "weapon" : "character"}>
              {#if isWeapon}<IconSword />{:else}{item.display_name.slice(0, 1)}{/if}
            </PortraitImage>
          </span>
          <span>{item.display_name}</span>
          {#if picked === item.internal_name}<IconCheckCircle />{/if}
        </button>
      {/each}
      {#if !choices.length && query.trim()}
        <p>没有匹配的{label}</p>
      {/if}
    </div>
  {/if}
  <div class="actions">
    <span title={selectedName}>{selectedName ? `安装到 · ${selectedName}` : scope ? `请选择${label}` : "请选择安装分类"}</span>
    <button
      type="button"
      class="lm-primary"
      disabled={!target || !selectedName || gameRunning}
      onclick={() => {
        if (target && selectedName && !gameRunning) onconfirm(target);
      }}
    >安装</button>
  </div>
</div>

<style>
  .target-picker { display: grid; gap: 11px; min-width: 0; }
  .scopes { display: flex; flex-wrap: wrap; gap: 6px; }
  .scopes button { font-size: 12px; height: 30px; padding-inline: 11px; }
  .scopes button[aria-pressed=true], .choice[aria-pressed=true] {
    color: var(--lm-accent);
    border-color: color-mix(in srgb, currentColor 48%, transparent);
    background: var(--lm-selected);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 9px;
    padding-inline: 11px 4px;
    height: 34px;
    color: var(--lm-sub);
    background: var(--lm-inset);
    border-radius: 9px;
    border: 1px solid var(--lm-border);
  }
  .search:focus-within { border-color: var(--lm-accent); }
  .search input { color: var(--lm-ink); flex: 1; min-width: 0; outline: none; font-size: 13px; }
  .search button { height: 26px; width: 26px; }
  .matches { margin-right: 7px; font-size: 12px; font-variant-numeric: tabular-nums; }
  .choices {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 8px;
    max-height: min(32vh, 242px);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .choice {
    justify-content: flex-start;
    padding: 5px;
    gap: 9px;
    font-size: 13px;
    color: var(--lm-text);
    min-width: 0;
    border: 1px solid transparent;
    border-radius: 10px;
  }
  .choice[aria-pressed=false]:hover { background: var(--lm-hover); }
  .choice span:nth-child(2), .actions span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .choice > :global(svg) { margin-left: auto; margin-right: 3px; }
  .choices p { grid-column: 1 / -1; padding: 12px; text-align: center; }
  .lm-avatar {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    color: var(--lm-sub);
    background-color: var(--lm-inset);
  }
  .actions {
    padding-top: 10px;
    border-top: 1px solid var(--lm-line);
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--lm-sub);
    gap: 10px;
    font-size: 12px;
  }
  .actions button { flex: none; min-width: 84px; }
</style>
