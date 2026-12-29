<script lang="ts">
  import type { HTMLSelectAttributes } from "svelte/elements";
  import { IconChevronDown } from "./icons";

  let { children, ...attributes }: Pick<HTMLSelectAttributes,
    "children" | "name" | "aria-label" | "disabled" | "onchange" | "style"
  > & { value?: string | number } = $props();
</script>

<!-- 保留 select 的键盘、分组和表单语义。旧版 WebView2 仍可使用原生选择器。 -->
<select class="lm-field" {...attributes}>
  <button type="button" inert aria-hidden="true">
    <selectedcontent></selectedcontent>
    <IconChevronDown />
  </button>
  {@render children?.()}
</select>

<style>
  select.lm-field {
    min-width: 0;
    max-width: 100%;
    color: var(--lm-ink);
    cursor: pointer;
    transition: border-color .14s, box-shadow .14s;
  }
  select:disabled { cursor: default; opacity: .56; }
  select.lm-field:enabled:hover {
    border-color: color-mix(in srgb, var(--lm-accent) 48%, var(--lm-control-border));
  }
  select.lm-field:is(:focus-visible, :open) {
    border-color: var(--lm-accent);
    outline: 1px solid var(--lm-accent);
    outline-offset: -1px;
    box-shadow: 0 0 0 3px var(--lm-selected);
  }

  @supports (appearance: base-select) {
    select.lm-field, select::picker(select) { appearance: base-select; }
    select.lm-field { display: flex; align-items: center; }
    select::picker-icon { display: none; }
    button {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
      width: 100%;
      text-align: start;
    }
    selectedcontent {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    button :global(svg) { color: var(--lm-sub); transition: transform .16s var(--lm-ease); }
    select:open button :global(svg) { color: var(--lm-accent); transform: rotate(180deg); }

    /* 由浏览器在顶层定位并翻转，避开弹窗和筛选面板的滚动裁切。 */
    select::picker(select) {
      width: anchor-size(width);
      max-height: min(240px, 45vh);
      margin-block: 6px;
      padding: 6px;
      border: 1px solid var(--lm-border);
      border-radius: var(--lm-popover-radius);
      background: var(--lm-floating);
      backdrop-filter: var(--lm-glass-filter);
      box-shadow: var(--lm-shadow);
      color: var(--lm-text);
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: color-mix(in srgb, var(--lm-sub) 55%, transparent) transparent;
    }
    select :global(optgroup) { color: var(--lm-sub); font-size: 12px; }
    select :global(option) {
      position: relative;
      display: flex;
      align-items: center;
      min-height: 34px;
      padding: 6px 30px 6px 10px;
      border-radius: var(--lm-r);
      color: var(--lm-text);
      background: transparent;
      font-size: 13px;
      font-weight: 400;
      line-height: 1.5;
      white-space: normal;
      overflow-wrap: anywhere;
      cursor: pointer;
    }
    select :global(option:is(:hover, :focus)) { color: var(--lm-ink); background: var(--lm-hover); }
    select :global(option:checked) { color: var(--lm-accent); background: var(--lm-selected); font-weight: 600; }
    select :global(option:focus-visible) { outline: 1px solid var(--lm-accent); outline-offset: -1px; }
    select :global(option::checkmark) {
      content: "";
      position: absolute;
      right: 12px;
      width: 10px;
      height: 6px;
      border: solid currentColor;
      border-width: 0 0 1.6px 1.6px;
      transform: translateY(-1px) rotate(-45deg);
    }
  }
</style>
