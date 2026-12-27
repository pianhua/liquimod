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
    <path d="M14.5 3.5 20.5 9.5 10 20l-3-1-1-3z" fill="currentColor" fill-opacity="0.22" stroke="none" />
  {/if}
  <path d="M14.5 3.5 20.5 9.5 10 20l-3-1-1-3z" />
  <path d="m4 20 3-3M12 6l6 6" />
</svg>
