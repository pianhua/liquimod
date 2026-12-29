<script module lang="ts">
  import { IconTrash, IconLayers, IconGrid, IconBroom, IconBookmark, IconKeyboard, IconLink } from "$lib/components/icons";
  import type { Section } from "./store.svelte";

  const icons = {
    collections: IconLayers, outfits: IconGrid, tidy: IconBroom, plans: IconBookmark,
    keys: IconKeyboard, online: IconLink, bin: IconTrash,
  } satisfies Record<Section, typeof IconLayers>;
</script>

<script lang="ts">
  let { section, size = 16 }: { section: Section; size?: number } = $props();
  const Icon = $derived(icons[section]);
</script>

<Icon {size} />
