<script lang="ts">
  import { onMount } from "svelte";
  import { pushEscHandler } from "$lib/esc";
  import { toast, toastError } from "$lib/toast.svelte";
  import { portraitVars } from "$lib/portraits";
  import {
    api,
    getCachedCharacterImage,
    portraitUrl,
    type AssetKind,
    type CharacterSummary,
    type ModDto,
  } from "$lib/api";
  import { IconClose, IconSearch, IconCheckCircle } from "$lib/components/icons";

  let {
    mod,
    currentCharacter,
    characters,
    game = "hsr",
    assetKind = "character",
    entityLabel = "角色",
    onClose,
    onReassigned,
  }: {
    mod: ModDto;
    currentCharacter: string;
    characters: CharacterSummary[];
    game?: "hsr" | "genshin";
    assetKind?: AssetKind;
    entityLabel?: string;
    onClose: () => void;
    onReassigned: (newCharacter: string) => void;
  } = $props();

  let search = $state("");
  let selectedTarget = $state<string | null>(null);
  let isSubmitting = $state(false);
  let inputEl = $state<HTMLInputElement | null>(null);
  let failedImages = $state<Record<string, string>>({});

  // 过滤后的角色列表
  let filteredCharacters = $derived(
    characters.filter((c) => {
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        c.internal_name.toLowerCase().includes(q) ||
        c.display_name.toLowerCase().includes(q)
      );
    }),
  );

  // 是否允许新建角色（当搜索词非空，且现有角色中无完全匹配时）
  let isNewCharacter = $derived(() => {
    const q = search.trim();
    if (!q) return false;
    return !characters.some(
      (c) =>
        c.internal_name.toLowerCase() === q.toLowerCase() ||
        c.display_name.toLowerCase() === q.toLowerCase(),
    );
  });

  onMount(() => {
    inputEl?.focus();
    const popEsc = pushEscHandler(() => {
      onClose();
      return true;
    });
    return () => popEsc();
  });

  function imageSrc(c: CharacterSummary): string {
    const imageGame = game === "genshin" ? "Genshin" : "Honkai";
    return (
      getCachedCharacterImage(c.image ?? "", imageGame, assetKind) ||
      portraitUrl(c.image ?? "", game, assetKind)
    );
  }

  async function handleConfirm() {
    const target = selectedTarget ?? (isNewCharacter() ? search.trim() : null);
    if (!target) return;
    if (target === currentCharacter) {
      onClose();
      return;
    }
    isSubmitting = true;
    try {
      await api.reassignMod(mod.id, target);
      toast(`已成功将「${mod.name}」移动到${entityLabel}【${target}】`);
      onReassigned(target);
      onClose();
    } catch (e) {
      toastError(String(e));
    } finally {
      isSubmitting = false;
    }
  }
</script>

<div
  class="reassign-backdrop"
  role="dialog"
  aria-modal="true"
  aria-labelledby="reassign-modal-title"
>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="lm-dialog reassign-panel" onclick={(e) => e.stopPropagation()}>
    <header>
      <div class="min-w-0">
        <h2 id="reassign-modal-title">重新分配{entityLabel}</h2>
        <p class="reassign-desc">
          将「{mod.name}」从当前{entityLabel}【{currentCharacter}】迁移至新{entityLabel}
        </p>
      </div>
      <button
        type="button"
        class="lm-icon"
        onclick={onClose}
        title="关闭 (Esc)"
        aria-label="关闭"
      >
        <IconClose size={14} />
      </button>
    </header>

    <div class="reassign-search">
      <IconSearch class="reassign-searchicon" size={15} />
      <input
        bind:this={inputEl}
        type="text"
        class="lm-field"
        placeholder={`搜索${entityLabel}（中文/英文）或输入新${entityLabel}名…`}
        aria-label={`搜索${entityLabel}`}
        bind:value={search}
        onkeydown={(e) => {
          if (e.key === "Enter") {
            handleConfirm();
          }
        }}
      />
    </div>

    <div class="reassign-list">
      {#if isNewCharacter()}
        <button
          type="button"
          class="lm-option reassign-row"
          class:reassign-row-on={selectedTarget === search.trim()}
          onclick={() => (selectedTarget = search.trim())}
        >
          <span class="lm-avatar reassign-initial" aria-hidden="true">+</span>
          <span class="reassign-text">
            <span class="reassign-name" style="color: var(--lm-accent)">新建{entityLabel}「{search.trim()}」</span>
            <span class="reassign-sub">将为此{entityLabel}创建新的 Library 目录</span>
          </span>
        </button>
      {/if}

      {#each filteredCharacters as char (char.internal_name)}
        {@const isCurrent = char.internal_name === currentCharacter}
        {@const isSelected = selectedTarget === char.internal_name}
        <button
          type="button"
          class="lm-option reassign-row"
          class:reassign-row-on={isSelected}
          class:reassign-row-current={isCurrent}
          disabled={isCurrent}
          onclick={() => {
            if (!isCurrent) selectedTarget = char.internal_name;
          }}
        >
          {#if char.image && failedImages[char.internal_name] !== char.image}
            <span class="lm-avatar" style={portraitVars(char.image)}>
              <img
                src={imageSrc(char)}
                alt=""
                draggable="false"
                onerror={() => (failedImages = { ...failedImages, [char.internal_name]: char.image ?? "" })}
              />
            </span>
          {:else}
            <span class="lm-avatar reassign-initial" style={portraitVars(null)} aria-hidden="true">
              {char.display_name.slice(0, 1)}
            </span>
          {/if}
          <span class="reassign-text">
            <span class="reassign-name">
              <span class="truncate">{char.display_name}</span>
              {#if char.internal_name !== char.display_name}
                <small>({char.internal_name})</small>
              {/if}
            </span>
            <span class="reassign-sub">{char.total} 个现有 Mod</span>
          </span>
          {#if isCurrent}
            <span class="reassign-current">当前归属</span>
          {:else if isSelected}
            <IconCheckCircle class="text-[var(--lm-accent)] shrink-0" size={16} />
          {/if}
        </button>
      {/each}
      {#if filteredCharacters.length === 0 && !isNewCharacter()}
        <div class="reassign-empty">未找到匹配{entityLabel}</div>
      {/if}
    </div>

    <footer>
      <button type="button" class="lm-outline" onclick={onClose}>取消</button>
      <button
        type="button"
        class="lm-primary"
        disabled={(!selectedTarget && !isNewCharacter()) || isSubmitting}
        onclick={handleConfirm}
      >
        {isSubmitting ? "正在迁移…" : "确认迁移"}
      </button>
    </footer>
  </div>
</div>

<style>
  .reassign-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 16px;
    background: var(--lm-veil);
    backdrop-filter: blur(4px);
  }
  .reassign-panel {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    max-height: min(80vh, 580px);
    gap: 12px;
    overflow: hidden;
  }
  .reassign-panel header {
    flex: none;
    margin-bottom: 0;
  }
  .reassign-desc {
    margin-top: 4px;
    font-size: 12px;
    color: var(--lm-sub);
    overflow-wrap: anywhere;
  }
  .reassign-search {
    position: relative;
    flex: none;
  }
  :global(.reassign-searchicon) {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--lm-sub);
    pointer-events: none;
    width: 15px;
    height: 15px;
  }
  .reassign-search .lm-field {
    padding-left: 32px;
    background: var(--lm-canvas);
  }
  .reassign-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-right: 2px;
  }
  .reassign-row {
    justify-content: flex-start;
    gap: 11px;
    padding: 7px 9px;
    min-height: 48px;
    border-radius: 9px;
  }
  .reassign-row-on {
    background: var(--lm-selected);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--lm-accent) 50%, transparent);
    color: var(--lm-ink);
    opacity: 1;
  }
  .reassign-row-current {
    opacity: 0.5;
  }
  .reassign-initial {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    font-weight: 600;
    color: var(--lm-sub);
  }
  .reassign-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
    gap: 2px;
    white-space: normal;
    text-align: left;
  }
  .reassign-name {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 500;
    color: var(--lm-ink);
    min-width: 0;
  }
  .reassign-name small {
    font-size: 11px;
    color: var(--lm-sub);
  }
  .reassign-sub {
    font-size: 12px;
    color: var(--lm-sub);
  }
  .reassign-current {
    font-size: 11px;
    color: var(--lm-sub);
    flex: none;
  }
  .reassign-empty {
    padding: 28px 0;
    text-align: center;
    font-size: 13px;
    color: var(--lm-sub);
  }
  .reassign-panel footer {
    flex: none;
    margin-top: 0;
    padding-top: 12px;
    border-top: 1px solid var(--lm-line);
  }
  .lm-avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center top;
    display: block;
  }
</style>
