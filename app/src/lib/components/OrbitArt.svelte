<script lang="ts">
  let { id = "lm-orbit-planet" }: { id?: string } = $props();
</script>

<svg class="lm-orbit" viewBox="0 0 220 100" aria-hidden="true" fill="none">
  <defs>
    <radialGradient {id} cx=".65" cy="0" r=".8">
      <stop stop-color="currentColor" stop-opacity=".3" />
      <stop offset="1" stop-color="currentColor" stop-opacity="0" />
    </radialGradient>
  </defs>
  <circle cx="113" cy="213" r="172" fill="url(#{id})" stroke="currentColor" stroke-opacity=".5" />
  <path
    d="M-21 83Q65 10 244 48M-16 88Q102 24 250 28"
    stroke="currentColor"
    stroke-opacity=".35"
    stroke-width=".65"
  />
  <path
    fill="currentColor"
    d="M172 9q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8ZM201 30l2 4 4 1-4 1-2 4-1-4-4-1 4-1zM23 48l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"
  />
  <g fill="currentColor">
    <circle cx="193" cy="8" r=".9" />
    <circle cx="160" cy="35" r="1.5" />
    <circle cx="42" cy="36" r="1" />
    <circle cx="137" cy="9" r=".8" />
  </g>
</svg>
