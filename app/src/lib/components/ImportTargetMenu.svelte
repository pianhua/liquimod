<script lang="ts">
  import { onMount, tick, type Snippet } from "svelte";
  import { evidence, type ImportTarget } from "$lib/importReview";
  import { menuOrigin } from "$lib/menuNavigation";
  import type { ImportCandidate } from "$lib/api";
  import { IconCheckCircle, IconSearch } from "./icons";

  let { anchor, targets, selected, current, candidates, avatar, onpick, onclose }: {
    anchor: HTMLButtonElement;
    targets: Map<string, ImportTarget>;
    selected?: string;
    current: string | null;
    candidates: ImportCandidate[];
    avatar: Snippet<[ImportTarget]>;
    onpick: (id: string) => void;
    onclose: (restore: boolean) => void;
  } = $props();

  let panel: HTMLDivElement;
  let input: HTMLInputElement;
  let list: HTMLDivElement;
  let query = $state("");
  let cursor = $state(0);
  const options = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const hints = new Map(candidates.map((item) => [item.target, evidence(item)]));
    if (current && !hints.has(current)) hints.set(current, "当前目标");
    const ordered = new Set([...hints.keys(), ...targets.keys()]);
    return Array.from(ordered).flatMap((id) => {
      const target = targets.get(id);
      return target?.search.includes(q) ? [{ target, hint: hints.get(id) }] : [];
    });
  });

  function keydown(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) reset("");
      else onclose(true);
    } else if (e.key === "Tab") {
      onclose(true);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (options[cursor]) onpick(options[cursor].target.id);
    } else if (["ArrowUp", "ArrowDown"].includes(e.key) && options.length) {
      e.preventDefault();
      cursor = (cursor + (e.key === "ArrowUp" ? -1 : 1) + options.length) % options.length;
      list.children[cursor]?.scrollIntoView?.({ block: "nearest" });
    }
  }

  function reset(value: string) {
    query = value;
    cursor = 0;
    list.scrollTop = 0;
  }

  onMount(() => {
    if (panel.showPopover) {
      panel.popover = "manual";
      panel.showPopover();
    }
    const rect = anchor.getBoundingClientRect();
    const below = innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    const up = below < 320 && above > below;
    panel.style.maxHeight = Math.min(368, up ? above : below) + "px";
    const width = panel.offsetWidth;
    const left = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
    panel.style.left = left + "px";
    panel.style.setProperty("--lm-menu-origin", menuOrigin(rect, left, width, up));
    // 向上弹出时固定底边，搜索缩短列表后不遮挡触发按钮。
    if (up) panel.style.bottom = innerHeight - rect.top + 6 + "px";
    else panel.style.top = rect.bottom + 6 + "px";
    input.focus({ preventScroll: true });
    void tick().then(() => {
      if (list && selected && !candidates.length && !current) {
        cursor = Math.max(0, options.findIndex(({ target }) => target.id === selected));
        list.children[cursor]?.scrollIntoView?.({ block: "nearest" });
      }
    });
    const outside = (e: Event) => {
      if (!panel.contains(e.target as Node) && !anchor.contains(e.target as Node)) onclose(e.type === "scroll");
    };
    const dismiss = () => onclose(true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", dismiss);
    };
  });
</script>

<div class="lm-popover import-picker" bind:this={panel}>
  <div class="target-search">
    <IconSearch />
    <input
      bind:this={input} type="text" role="combobox" aria-label="搜索安装目标"
      aria-expanded="true" aria-autocomplete="list" aria-controls="import-options"
      aria-activedescendant={options.length ? "import-option-" + cursor : undefined}
      autocomplete="off" placeholder="搜索角色、武器或分类" value={query}
      oninput={(event) => reset(event.currentTarget.value)} onkeydown={keydown}
    />
  </div>
  <div role="listbox" aria-label="安装目标" id="import-options" bind:this={list}>
    {#each options as option, index (option.target.id)}
      {@const target = option.target}
      <button
        type="button" class="lm-option" role="option" tabindex="-1" id={"import-option-" + index}
        aria-selected={selected === target.id} class:active={index === cursor}
        onpointermove={() => (cursor = index)} onmousedown={(event) => event.preventDefault()}
        onclick={() => onpick(target.id)}
      >
        {@render avatar(target)}
        <span>{target.label}</span>
        {#if selected === target.id}<IconCheckCircle />{/if}
        <small title={option.hint}>{option.hint ?? target.group}</small>
      </button>
    {/each}
  </div>
  {#if !options.length}<p role="status">未找到匹配的目标</p>{/if}
</div>

<style>
  .import-picker {
    display: flex;
    flex-direction: column;
    width: min(324px, 94vw);
    max-width: 94vw;
    overflow: hidden;
    padding: 0;
  }
  .target-search {
    flex: none;
    height: 44px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    border-bottom: 1px solid var(--lm-line);
    color: var(--lm-sub);
  }
  .target-search input {
    outline: none;
    font-size: 13px;
    flex: 1;
    color: var(--lm-ink);
    min-width: 0;
  }
  [role=listbox] { overflow-y: auto; overscroll-behavior: contain; padding: 4px; }
  .lm-option { height: 40px; padding: 0 8px; }
  .lm-option.active { background: var(--lm-selected); color: var(--lm-ink); }
  .lm-option span, .lm-option small { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .lm-option small { font-size: 12px; margin-left: auto; max-width: 44%; }
  .lm-option :global(> svg) { color: var(--lm-accent); }
  p { padding: 8px 12px 16px; text-align: center; }
</style>
