<script lang="ts">
  const shortcuts = [
    ["全局搜索", ["Ctrl", "K"]],
    ["搜索当前列表", ["Ctrl", "F"]],
    ["后退 / 前进", ["Alt", "← / →"]],
    ["在图鉴中移动焦点", ["↑ ↓ ← →"]],
    ["逐项多选 Mod", ["Ctrl", "单击"]],
    ["连续选择 Mod", ["Shift", "单击"]],
    ["全选当前 Mod 列表", ["Ctrl", "A"]],
    ["重新扫描库", ["F5"]],
    ["手动热重载", ["F10"]],
    ["预览上一张 / 下一张", ["← / →"]],
    ["缩小 / 放大预览图", ["− / +"]],
    ["重置预览缩放", ["0"]],
    ["取消拖动或关闭浮层", ["Esc"]],
  ] as const;
</script>

<details>
  <summary class="lm-disclosure"><b>常用快捷键</b></summary>
  <dl>
    {#each shortcuts as [description, keys]}
      <div>
        <dt>{description}</dt>
        <dd>{#each keys as key}<kbd>{key}</kbd>{/each}</dd>
      </div>
    {/each}
  </dl>
</details>

<style>
  summary { min-height: 50px; }
  summary b { font-weight: 500; }
  dl {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 245px), 1fr));
    gap: 12px 32px;
    padding: 16px;
    margin: 0 0 16px;
    background: var(--lm-inset);
    border-radius: 12px;
    font-size: 13px;
  }
  dl div, dd { display: flex; align-items: center; gap: 5px; }
  dl div { justify-content: space-between; }
  dt { color: var(--lm-text); }
  kbd {
    display: inline-block;
    background: var(--lm-control);
    color: var(--lm-text);
    min-width: 23px;
    padding: 2px 6px;
    text-align: center;
    border: 1px solid var(--lm-border);
    border-bottom-width: 2px;
  }
</style>
