<script lang="ts">
  let { id = "lm-orbit-planet" }: { id?: string } = $props();
</script>

<svg class="lm-orbit" viewBox="0 0 220 100" preserveAspectRatio="none" aria-hidden="true" fill="none">
  <defs>
    <linearGradient {id} x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="currentColor" stop-opacity=".32" />
      <stop offset="1" stop-color="currentColor" stop-opacity=".02" />
    </linearGradient>
  </defs>
  <path d="M0 56Q65 30 125 37T220 13V100H0Z" fill="url(#{id})" />
  <path d="M0 43C95 74 136 12 220 34V100H0Z" fill="url(#{id})" />
  <path d="M0 60C61 21 134 55 220 13M0 67Q65 22 142 38T232 20" stroke="currentColor" stroke-opacity=".47" stroke-width=".8" />
  <g fill="currentColor">
    <path d="M135 18q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5ZM200 33l1.5 4 4 1.5-4 1-1.5 4-1-4-4-1 4-1.5z" />
    <circle cx="152" cy="16" r="1.1" />
    <circle cx="102" cy="32" r="1.6" />
    <circle cx="192" cy="23" r="1.1" />
  </g>
</svg>
