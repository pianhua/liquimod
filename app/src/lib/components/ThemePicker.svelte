<script lang="ts">
  import type { ThemeChoice } from "$lib/theme";
  import { IconCheckCircle } from "./icons";

  let {
    value,
    busy = false,
    onpick,
  }: {
    value: string;
    busy?: boolean;
    onpick?: (theme: ThemeChoice) => void;
  } = $props();

  const choices = [
    ["auto", "跟随系统"],
    ["light", "亮色"],
    ["dark", "暗色"],
  ] as const;
</script>

{#snippet sample(theme: "light" | "dark")}
  <span class="lm-theme-sample" data-theme={theme}>
    <span class="rail"><i></i><i></i><i></i></span>
    <span class="mini-grid"><i></i><i></i><i></i></span>
  </span>
{/snippet}

<div class="themes" role="group" aria-label="界面主题" aria-busy={busy}>
  {#each choices as [id, label]}
    <button
      type="button"
      aria-pressed={value === id}
      aria-disabled={busy || !onpick}
      onclick={() => !busy && value !== id && onpick?.(id)}
    >
      <span class="sample-frame" aria-hidden="true">
        {#if id === "auto"}
          {@render sample("light")}
          {@render sample("dark")}
        {:else}
          {@render sample(id)}
        {/if}
      </span>
      <span class="caption">
        {label}
        {#if value === id}<IconCheckCircle />{/if}
      </span>
    </button>
  {/each}
</div>

<style>
  .themes {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--lm-gutter);
    padding-block: 12px 8px;
  }
  button {
    display: grid;
    gap: 0;
    min-width: 0;
    padding: 6px 6px 0;
    border-radius: 14px;
    border: 1px solid var(--lm-border);
    background: var(--lm-panel);
    grid-template-columns: 100%;
  }
  button[aria-disabled=true] { cursor: default; }
  button[aria-disabled=false]:hover { border-color: var(--lm-sub); }
  button[aria-pressed=true] {
    color: var(--lm-accent);
    background: var(--lm-panel);
    border-color: var(--lm-accent);
    box-shadow: inset 0 0 0 1px var(--lm-accent);
  }
  .caption {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-inline: 6px;
    height: 36px;
    font-size: 13px;
    font-weight: 600;
  }
  .sample-frame {
    position: relative;
    overflow: hidden;
    border: 1px solid var(--lm-line);
    border-radius: 9px;
    height: clamp(72px, 13cqw, 108px);
  }
  .lm-theme-sample {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-columns: 24% 1fr;
    background: var(--lm-wallpaper, var(--lm-canvas));
    pointer-events: none;
  }
  .lm-theme-sample + .lm-theme-sample { clip-path: polygon(58% 0, 100% 0, 100% 100%, 42% 100%); }
  .rail {
    display: flex;
    flex-direction: column;
    gap: 9%;
    padding: 10% 12%;
    background: var(--lm-sidebar);
    margin: 4px 0 4px 4px;
    border-radius: 6px;
  }
  .rail::before, .rail::after, .rail i {
    content: "";
    height: 5%;
    border-radius: 3px;
    background: var(--lm-border);
  }
  .rail::before { background: var(--lm-accent); height: 10%; width: 68%; margin-block: 12%; }
  .rail::after { margin-top: auto; background: var(--lm-launch); height: 14%; }
  .mini-grid {
    position: relative;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    padding: 0 7% 7%;
    gap: 6%;
    align-items: end;
  }
  .mini-grid::before, .mini-grid::after {
    content: "";
    position: absolute;
    top: 12%;
    height: 10%;
    border-radius: var(--lm-pill);
  }
  .mini-grid::before { left: 7%; width: 22%; background: var(--lm-text); }
  .mini-grid::after { right: 7%; width: 18%; background: var(--lm-accent); }
  .mini-grid i {
    position: relative;
    overflow: hidden;
    height: 61%;
    border-radius: 14%;
    background:
      radial-gradient(ellipse 26% 27% at 50% 42%, var(--lm-panel) 90%, transparent 100%),
      radial-gradient(ellipse 56% 45% at 50% 100%, var(--lm-panel) 90%, transparent 100%),
      linear-gradient(140deg, color-mix(in srgb, var(--tint) 58%, var(--lm-panel)), var(--lm-selected));
    box-shadow: var(--lm-card-shadow);
  }
  .mini-grid i:nth-child(1) { --tint: #a89aff; }
  .mini-grid i:nth-child(2) { --tint: #73d9c1; }
  .mini-grid i:nth-child(3) { --tint: #ffab83; }
</style>
