<script lang="ts">
  import Updates from "$lib/online/Updates.svelte";
  import { onMount } from "svelte";
  import tide from "$lib/assets/brand/tide.png?url";
  import wordmark from "$lib/assets/brand/wordmark-on-dark.svg?url";
  import lian from "$lib/assets/brand/lian.png?url";
  import { isTauri } from "$lib/api";

  // 版本取自运行中的程序，不硬编码
  let version = $state("");

  onMount(async () => {
    if (!isTauri()) return;
    try {
      const { getVersion } = await import("@tauri-apps/api/app");
      version = await getVersion();
    } catch {}
  });
</script>

<div class="lm-sea">
  <img class="lm-horizon" src={tide} alt="小涟掠过夜海，灯塔映在海面上" draggable="false" />
  <img class="lm-signature" src={wordmark} alt="LiquiMod" draggable="false" />
</div>
<div class="lm-aboutcopy">
  <div class="lm-headline">
    <h2>LiquiMod</h2>
    {#if version}<small>v{version}</small>{/if}
  </div>
  <p>管理《崩坏：星穹铁道》《原神》《绝区零》《鸣潮》的 Mod 与外观。</p>
  <Updates />
  <div class="lm-story">
    <img src={lian} alt="" draggable="false" />
    <div>
      <h3>小涟</h3>
      <p>小涟是一只在星海里收集光点的蝠鲼。每当你收藏一个角色，它就把一颗星星带回尾尖。</p>
    </div>
  </div>
</div>
