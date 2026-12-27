<script lang="ts">
  let { size = 16, class: className = "", duotone = true }: { size?: number; class?: string; duotone?: boolean } = $props();
</script>

<svg
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"
  class="shrink-0 {className}"
>
  {#if duotone}
    <path d="M12 14c-2-4-6-6-9-6 0 4 2 7 5 8 0-4 1-1 4-2zm0 0c2-4 6-6 9-6 0 4-2 7-5 8 0-4-1-1-4-2z" fill="currentColor" fill-opacity="0.22" stroke="none" />
  {/if}
  <path d="M12 14c-2-4-6-6-9-6 0 4 2 7 5 8-1-2-2-4-3-5 2 1 4 2 7 3z" />
  <path d="M12 14c2-4 6-6 9-6 0 4-2 7-5 8 1-2 2-4 3-5-2 1-4 2-7 3z" />
</svg>
