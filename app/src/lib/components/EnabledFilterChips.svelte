<script lang="ts">
  import type { EnabledFilter } from "$lib/view";

  let {
    value = $bindable("all"),
  }: {
    value: EnabledFilter;
  } = $props();

  const options: [EnabledFilter, string][] = [
    ["all", "全部"],
    ["on", "已启用"],
    ["off", "未启用"],
  ];
</script>

<div class="lm-elements" role="group" aria-label="Mod 状态筛选">
  {#each options as [v, label] (v)}
    <button
      type="button"
      class="lm-el"
      aria-pressed={value === v}
      onclick={() => (value = v)}
    >
      {label}
    </button>
  {/each}
</div>
