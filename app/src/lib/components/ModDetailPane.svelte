<script lang="ts">
  import { untrack } from "svelte";
  import {
    api,
    type CategoryDto,
    type CharacterSummary,
    type ModDto,
    type ModKeyBindingDto,
    type ModImageDto,
  } from "$lib/api";
  import { toast, toastError } from "$lib/toast.svelte";
  import { portraitVars } from "$lib/portraits";
  import OrbitArt from "./OrbitArt.svelte";
  import InlineNotice from "./InlineNotice.svelte";
  import Toggle from "./Toggle.svelte";
  import CategoryMenu from "./CategoryMenu.svelte";
  import { open } from "@tauri-apps/plugin-dialog";
  import { pushEscHandler } from "$lib/esc";
  import {
    IconFolder,
    IconFolderOpen,
    IconTrash,
    IconPencil,
    IconPackage,
    IconClose,
    IconKeyboard,
    IconLink,
    IconChevronRight,
    IconUpload,
    IconRefresh,
  } from "$lib/components/icons";

  let {
    mod,
    categories,
    character,
    variantLocked = false,
    mutationLocked = false,
    pending = false,
    disabledReason = "",
    overlay = false,
    width = undefined,
    ontoggle,
    onrename,
    onuninstall,
    onopen,
    onmove,
    onvariantchange,
    onmodchange,
    onclose,
  }: {
    mod: ModDto | null;
    categories: CategoryDto[];
    character?: CharacterSummary;
    variantLocked?: boolean;
    mutationLocked?: boolean;
    /** 开关提交中：禁止重复提交 */
    pending?: boolean;
    /** 开关禁用原因（与后端一致），作为 title 提示 */
    disabledReason?: string;
    /** 窄窗或网格模式：以覆盖抽屉呈现 */
    overlay?: boolean;
    /** 详情面板宽度（像素）；省略时使用设计默认 clamp */
    width?: number;
    ontoggle: (next: boolean) => void;
    onrename: (name: string) => Promise<boolean>;
    onuninstall: () => Promise<void>;
    onopen: () => void | Promise<void>;
    onmove: (categoryId: number | null) => void;
    onvariantchange?: (variant: string | null) => Promise<void>;
    onmodchange?: (id: number, patch: Partial<ModDto>) => void;
    onclose?: () => void;
  } = $props();

  let renaming = $state(false);
  let draft = $state("");
  let confirming = $state(false);
  let busy = $state(false);
  let cancelled = $state(false);
  let isExternal = $derived(mod?.storage_kind === "external");
  let sourceOffline = $derived(isExternal && mod?.source_available === false);
  let switchDisabled = $derived(sourceOffline || disabledReason !== "");
  let switchTitle = $derived(sourceOffline ? "外部源离线" : disabledReason);
  let failedThumb = $state<string | null>(null);
  let hasThumb = $derived(Boolean(mod?.thumb) && failedThumb !== mod?.thumb);

  // 🖼️ 现代化大图画廊与 Lightbox 状态
  let lightboxOpen = $state(false);
  let activeImageIndex = $state(0);
  let activeFallbackImage = $state<string | null>(null);
  let zoom = $state(1);
  let pan = $state({ x: 0, y: 0 });
  let isDragging = $state(false);
  let dragStart = $state({ x: 0, y: 0 });

  let keys = $state<ModKeyBindingDto[]>([]);
  let loadingKeys = $state(false);
  let images = $state<ModImageDto[]>([]);
  let loadingImages = $state(false);

  let noteDraft = $state("");
  let savingNote = $state(false);

  async function selectVariant(value: string | null) {
    if (!mod || busy || variantLocked || value === (mod.active_variant ?? null)) return;
    if (isExternal) {
      toastError("外部 Mod 为只读来源，不能在库内改写文件变体");
      return;
    }
    const targetId = mod.id;
    busy = true;
    try {
      await onvariantchange?.(value);
      if (mod?.id !== targetId) return;
      onmodchange?.(targetId, { active_variant: value });
      toast(`已切换变体：${value || "默认资源"}`);
    } catch (e) {
      if (mod?.id === targetId) toastError(String(e));
    } finally {
      busy = false;
    }
  }

  // 当 mod 切换时自动重置面板内部状态并拉取热键绑定与内置图集
  // 只以 modId 作为依赖：后台刷新产生同 id 的新对象时不重置正在进行的重命名/确认
  // 回填数据前核对选中 ID，避免晚到的图片/按键响应串到别的 Mod
  let modId = $derived(mod?.id ?? null);
  $effect(() => {
    const id = modId;
    let active = true;
    confirming = false;
    renaming = false;
    lightboxOpen = false;
    activeFallbackImage = null;
    failedThumb = null;
    keys = [];
    images = [];
    untrack(() => {
      noteDraft = mod?.note || "";
    });

    if (id == null) {
      loadingKeys = false;
      loadingImages = false;
      return;
    }

    loadingKeys = true;
    api.getModKeys(id)
      .then((res) => {
        if (active) keys = Array.isArray(res) ? res : [];
      })
      .catch(() => {
        if (active) keys = [];
      })
      .finally(() => {
        if (active) loadingKeys = false;
      });

    loadingImages = true;
    api.getModImages(id)
      .then((res) => {
        if (active) images = Array.isArray(res) ? res : [];
      })
      .catch(() => {
        if (active) images = [];
      })
      .finally(() => {
        if (active) loadingImages = false;
      });

    return () => {
      active = false;
    };
  });

  $effect(() => {
    if (lightboxOpen) {
      return pushEscHandler(() => {
        lightboxOpen = false;
        return true;
      });
    }
  });

  $effect(() => {
    if (renaming) {
      return pushEscHandler(() => {
        cancelRename();
        return true;
      });
    }
  });

  $effect(() => {
    if (confirming) {
      return pushEscHandler(() => {
        confirming = false;
        return true;
      });
    }
  });

  function fmtSize(b: number): string {
    if (b < 0) return "—";
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(0)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
    return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB`;
  }

  function fmtDate(ts: number): string {
    const d = new Date(ts * 1000);
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }

  function startRename() {
    if (!mod || mutationLocked) return;
    draft = mod.name;
    renaming = true;
  }

  async function commitRename() {
    if (!mod || cancelled) {
      cancelled = false;
      return;
    }
    if (mutationLocked) {
      renaming = false;
      return;
    }
    const targetId = mod.id;
    const v = draft.trim();
    if (!v || v === mod.name || busy) {
      renaming = false;
      return;
    }
    busy = true;
    try {
      const ok = await onrename(v);
      if (ok && mod?.id === targetId) renaming = false;
    } finally {
      busy = false;
    }
  }

  function cancelRename() {
    cancelled = true;
    renaming = false;
  }

  function onInputKeydown(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      void commitRename();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelRename();
    }
  }

  async function confirmUninstall() {
    if (!mod || busy || mutationLocked) return;
    const targetId = mod.id;
    busy = true;
    try {
      await onuninstall();
      if (mod?.id === targetId) confirming = false;
    } finally {
      busy = false;
    }
  }

  async function openModFolder() {
    if (!mod) return;
    if (sourceOffline) {
      toastError("外部 Mod 源目录当前不可访问");
      return;
    }
    try {
      await onopen();
    } catch {
      // 容错
    }
  }

  async function pickCustomCover() {
    if (!mod || busy) return;
    if (isExternal) {
      toastError("外部 Mod 为只读来源，不能写入自定义封面");
      return;
    }
    const targetId = mod.id;
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"] }],
        title: "选择 Mod 封面图",
      });
      if (typeof selected !== "string" || mod?.id !== targetId) return;
      busy = true;
      const newThumb = await api.setModCustomCover(targetId, selected);
      if (mod?.id !== targetId) return;
      if (newThumb) onmodchange?.(targetId, { thumb: newThumb });
      const updatedImgs = await api.getModImages(targetId);
      if (mod?.id !== targetId) return;
      images = updatedImgs;
      toast("已更换 Mod 封面");
    } catch (e) {
      if (mod?.id === targetId) toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function setCoverFromGallery(img: ModImageDto) {
    if (!mod || busy) return;
    if (isExternal) {
      toastError("外部 Mod 为只读来源，不能写入封面");
      return;
    }
    const targetId = mod.id;
    busy = true;
    try {
      const newThumb = await api.setModCoverFromInternal(targetId, img.relative_path);
      if (mod?.id !== targetId) return;
      if (newThumb) onmodchange?.(targetId, { thumb: newThumb });
      const updatedImgs = await api.getModImages(targetId);
      if (mod?.id !== targetId) return;
      images = updatedImgs;
      toast(`已将「${img.filename}」设为 Mod 封面`);
    } catch (e) {
      if (mod?.id === targetId) toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function resetCover() {
    if (!mod || busy) return;
    if (isExternal) {
      toastError("外部 Mod 为只读来源，不能修改封面");
      return;
    }
    const targetId = mod.id;
    busy = true;
    try {
      const newThumb = await api.resetModCover(targetId);
      if (mod?.id !== targetId) return;
      onmodchange?.(targetId, { thumb: newThumb });
      const updatedImgs = await api.getModImages(targetId);
      if (mod?.id !== targetId) return;
      images = updatedImgs;
      toast("已恢复 Mod 默认封面");
    } catch (e) {
      if (mod?.id === targetId) toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function openCoverLightbox() {
    if (!mod) return;
    const targetId = mod.id;
    zoom = 1;
    pan = { x: 0, y: 0 };
    if (images.length > 0) {
      const coverIdx = images.findIndex((img) => img.is_cover);
      activeImageIndex = coverIdx >= 0 ? coverIdx : 0;
      activeFallbackImage = null;
      lightboxOpen = true;
      return;
    }
    try {
      const hdCover = await api.getModCoverImage(targetId);
      if (mod?.id !== targetId) return;
      activeFallbackImage = hdCover || mod.thumb || null;
    } catch {
      if (mod?.id !== targetId) return;
      activeFallbackImage = mod?.thumb ?? null;
    }
    if (mod?.id === targetId) lightboxOpen = true;
  }

  function openLightboxByIndex(idx: number) {
    activeImageIndex = idx;
    activeFallbackImage = null;
    zoom = 1;
    pan = { x: 0, y: 0 };
    lightboxOpen = true;
  }

  function nextImage() {
    if (images.length <= 1) return;
    activeImageIndex = (activeImageIndex + 1) % images.length;
    zoom = 1;
    pan = { x: 0, y: 0 };
  }

  function prevImage() {
    if (images.length <= 1) return;
    activeImageIndex = (activeImageIndex - 1 + images.length) % images.length;
    zoom = 1;
    pan = { x: 0, y: 0 };
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    const nextZoom = Math.min(5, Math.max(0.5, zoom + delta));
    zoom = nextZoom;
    if (zoom <= 1) {
      pan = { x: 0, y: 0 };
    }
  }

  function handleDblClick() {
    if (zoom === 1) {
      zoom = 2;
    } else {
      zoom = 1;
      pan = { x: 0, y: 0 };
    }
  }

  let rafId: number | null = null;

  function handleMouseDown(e: MouseEvent) {
    if (e.button !== 0) return;
    if (zoom > 1) {
      isDragging = true;
      dragStart = { x: e.clientX - pan.x, y: e.clientY - pan.y };

      const onGlobalMouseMove = (moveEvent: MouseEvent) => {
        if (!isDragging) return;
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          pan = {
            x: moveEvent.clientX - dragStart.x,
            y: moveEvent.clientY - dragStart.y,
          };
        });
      };

      const onGlobalMouseUp = () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        isDragging = false;
        window.removeEventListener("mousemove", onGlobalMouseMove);
        window.removeEventListener("mouseup", onGlobalMouseUp);
      };

      window.addEventListener("mousemove", onGlobalMouseMove, { passive: true });
      window.addEventListener("mouseup", onGlobalMouseUp, { once: true });
    }
  }

  function handleLightboxKeydown(e: KeyboardEvent) {
    if (!lightboxOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      lightboxOpen = false;
      return;
    }
    if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
      e.preventDefault();
      e.stopPropagation();
      nextImage();
    } else if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
      e.preventDefault();
      e.stopPropagation();
      prevImage();
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      e.stopPropagation();
      zoom = Math.min(5, zoom + 0.25);
    } else if (e.key === "-") {
      e.preventDefault();
      e.stopPropagation();
      zoom = Math.max(0.5, zoom - 0.25);
      if (zoom <= 1) pan = { x: 0, y: 0 };
    } else if (e.key === "0") {
      e.preventDefault();
      e.stopPropagation();
      zoom = 1;
      pan = { x: 0, y: 0 };
    }
  }

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        if (node.parentNode) {
          node.parentNode.removeChild(node);
        }
      },
    };
  }

  function focusOn(el: HTMLElement) {
    el.focus();
  }

  function handleSpotlightMove(e: MouseEvent) {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--spotlight-x", `${((e.clientX - rect.left) / rect.width) * 100}%`);
    el.style.setProperty("--spotlight-y", `${((e.clientY - rect.top) / rect.height) * 100}%`);
  }

  async function saveNote() {
    if (!mod || savingNote) return;
    const targetId = mod.id;
    const v = noteDraft.trim();
    if (v === (mod.note || "")) return;
    savingNote = true;
    try {
      await api.setModNote(targetId, v || null);
      if (mod?.id !== targetId) return;
      onmodchange?.(targetId, { note: v || null });
    } catch (e) {
      if (mod?.id === targetId) toastError(`保存备注失败：${e}`);
    } finally {
      savingNote = false;
    }
  }

  let currentCategoryName = $derived.by(() => {
    if (!mod || mod.category_id == null) return character?.display_name || "默认角色";
    const c = categories.find((x) => x.id === mod.category_id);
    return c ? c.name : "未分类";
  });

  let currentActiveImage = $derived.by(() => {
    if (images.length > 0 && activeImageIndex < images.length) {
      return images[activeImageIndex];
    }
    return null;
  });
</script>

<svelte:window onkeydown={handleLightboxKeydown} />

<div
  class="lm-inspector"
  class:lm-overlay={overlay}
  style={width ? `width: ${width}px` : undefined}
>
  {#if mod}
    {#if onclose}
      <div class="lm-caption">
        <h2>Mod 详情</h2>
        <button type="button" class="lm-icon" title="关闭详情" aria-label="关闭详情" onclick={onclose}>
          <IconClose size={15} />
        </button>
      </div>
    {/if}

    <div class="lm-info">
      {#if hasThumb}
        <button type="button" class="lm-zoom" aria-label="放大预览" title="放大预览" onclick={openCoverLightbox}>
          <div class="lm-art" style={portraitVars(character?.image)}>
            <OrbitArt id={`lm-info-sky-${mod.id}`} />
            <span class="lm-cameo">
              <img
                src={mod.thumb}
                alt={mod.name}
                draggable="false"
                onerror={() => (failedThumb = mod.thumb)}
              />
            </span>
          </div>
        </button>
      {:else}
        <div class="lm-art lm-noart lm-info-noart" style={portraitVars(character?.image)}>
          {#if isExternal}
            <IconLink size={22} />
          {:else}
            <IconFolder size={22} />
          {/if}
          <span>暂无预览图</span>
        </div>
      {/if}

      <div class="lm-modname">
        {#if renaming}
          <div class="flex items-center gap-1.5 flex-1 min-w-0">
            <input
              use:focusOn
              bind:value={draft}
              type="text"
              aria-label={`新名字 ${mod.name}`}
              class="lm-field"
              onkeydown={onInputKeydown}
              onblur={commitRename}
            />
            <button
              type="button"
              class="lm-icon lm-outline"
              title="取消 (Esc)"
              aria-label="取消重命名"
              onmousedown={(e) => e.preventDefault()}
              onclick={cancelRename}
            >
              <IconClose size={14} />
            </button>
          </div>
        {:else}
          <div class="flex items-center gap-1.5 min-w-0">
            <b title={mod.name}>{mod.name}</b>
            {#if isExternal}
              <small
                class="lm-badge"
                class:lm-warning={sourceOffline}
                title={sourceOffline ? "外部源目录当前不可访问" : "直接连接外部文件夹，LiquiMod 不会复制或删除源文件"}
              >
                {sourceOffline ? "离线" : "外部"}
              </small>
            {/if}
            <button
              type="button"
              class="lm-icon lm-titleedit"
              title={mutationLocked ? "游戏运行期间暂不支持重命名" : "重命名"}
              aria-label={`重命名 ${mod.name}`}
              disabled={mutationLocked}
              onclick={startRename}
            >
              <IconPencil size={14} />
            </button>
          </div>
        {/if}
        <div class="flex items-center gap-2 shrink-0">
          <small class:lm-enabled={mod.enabled}>{mod.enabled ? "已启用" : "未启用"}</small>
          <Toggle
            checked={mod.enabled}
            disabled={switchDisabled}
            pending={pending}
            title={switchTitle}
            ariaLabel={`启用 ${mod.name}`}
            onchange={(next) => ontoggle(next)}
          />
        </div>
      </div>

      {#if sourceOffline}
        <div class="lm-info-notice">
          <InlineNotice
            tone="warn"
            title="外部源目录暂时不可访问"
            detail="恢复该目录或盘符后，Mod 才能再次启用。"
          />
        </div>
      {/if}

      {#if mod.variants && mod.variants.length > 0}
        <section>
          <h3>
            <span>外观变体</span>
            <small>{variantLocked ? "游戏运行期间不可切换" : isExternal ? "外部只读" : mod.enabled ? "禁用后可切换" : `${mod.variants.length} 个选项`}</small>
          </h3>
          <div class="lm-choices flex-wrap" role="group" aria-label="选择 Mod 变体">
            {#each mod.variants as variant}
              {@const active = (mod.active_variant ?? mod.variants[0]?.name) === variant.name}
              <button
                type="button"
                class="lm-outline"
                aria-pressed={active}
                disabled={busy || pending || mod.enabled || variantLocked || isExternal}
                title={variantLocked
                  ? "游戏运行期间暂不支持切换 LiquiMod 文件变体"
                  : isExternal
                    ? "外部 Mod 为只读来源，不能在库内改写文件变体"
                    : mod.enabled
                      ? "请先禁用 Mod 后切换变体"
                      : `切换到 ${variant.name}`}
                onclick={() => selectVariant(variant.name)}
              >
                {variant.name}
              </button>
            {/each}
          </div>
          {#if variantLocked}
            <p class="lm-hint">游戏运行期间暂不可切换文件变体；Mod 内部按键与 ModUI 不受影响。</p>
          {:else if isExternal}
            <p class="lm-hint">外部 Mod 为只读来源；变体请在源目录或游戏内 ModUI 中处理。</p>
          {:else if mod.enabled}
            <p class="lm-hint">已启用时暂不可切换，请先禁用后修改。</p>
          {/if}
        </section>
      {/if}

      <section>
        <h3><span>信息</span></h3>
        <div class="lm-kv"><span>来源</span><span>{isExternal ? (sourceOffline ? "外部源离线" : "外部目录 · 只读") : "LiquiMod 托管"}</span></div>
        <div class="lm-kv"><span>文件</span><span>{mod.file_count < 0 ? "—" : `${mod.file_count} 个文件`}</span></div>
        <div class="lm-kv"><span>占用体积</span><span>{fmtSize(mod.size_bytes)}</span></div>
        <div class="lm-kv"><span>安装日期</span><span>{fmtDate(mod.installed_at)}</span></div>
        <div class="lm-kv"><span>{mod.category_id == null ? "归属角色" : "所属分类"}</span><span title={currentCategoryName}>{currentCategoryName}</span></div>
        <div class="lm-kv lm-kv-path"><span>路径</span><span title={mod.path}>{mod.path}</span></div>
      </section>

      <section>
        <h3>
          <span>切换按键</span>
          <small>{loadingKeys ? "扫描中…" : keys.length > 0 ? `${keys.length} 组按键` : ""}</small>
        </h3>
        {#if keys.length > 0}
          <div class="flex flex-col gap-1.5">
            {#each keys as k, i (`${k.section}_${k.key}_${i}`)}
              <div class="lm-kv lm-keyrow">
                <span class="lm-keyinfo">
                  {#if k.variable}
                    <b title={`控制变量：${k.variable}`}>{k.variable}</b>
                    {#if k.comment && k.comment !== k.variable}<small>{k.comment}</small>{/if}
                  {:else if k.comment}
                    <b>{k.comment}</b><small>({k.section})</small>
                  {:else}
                    <b>{k.section}</b>
                  {/if}
                  {#if k.steps}<small>{k.steps} 档</small>{/if}
                </span>
                <span class="lm-keycaps">
                  <kbd>{k.formatted_key}</kbd>
                  {#if k.formatted_back}<span>/</span><kbd>{k.formatted_back}</kbd>{/if}
                </span>
              </div>
            {/each}
          </div>
        {:else if !loadingKeys}
          <p class="lm-hint">此 Mod 为静态外观，未配置 INI 动态切换热键。</p>
        {/if}
      </section>

      <section>
        <h3><span>备注</span><small>{savingNote ? "保存中…" : "失焦或回车自动保存"}</small></h3>
        <textarea
          bind:value={noteDraft}
          aria-label="备注"
          rows="3"
          placeholder="添加作者、来源或使用说明…"
          onblur={saveNote}
          onkeydown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              saveNote();
              (e.target as HTMLElement).blur();
            }
          }}
        ></textarea>
      </section>

      <section>
        <h3>
          <span>内置图集</span>
          <small>{loadingImages ? "扫描中…" : `${images.length} 张`}</small>
        </h3>
        {#if images.length > 0}
          <div class="lm-gallerygrid">
            {#each images as img, i (img.relative_path || `${img.filename}_${i}`)}
              <div
                class="lm-thumb group/img"
                role="button"
                tabindex="0"
                title={`${img.filename}${img.width && img.height ? ` (${img.width}×${img.height})` : ""} - 点击放大查看`}
                onclick={() => openLightboxByIndex(i)}
                onkeydown={(e) => (e.key === "Enter" || e.key === " ") && openLightboxByIndex(i)}
              >
                <img src={img.data_url} alt={img.filename} draggable="false" />
                {#if img.is_cover}<span class="lm-thumbcover">★ 封面</span>{/if}
                <div class="lm-thumbhover">
                  <span class="lm-thumbname">{img.filename}</span>
                  {#if !img.is_cover && !isExternal}
                    <button
                      type="button"
                      class="lm-thumbset"
                      onclick={(e) => {
                        e.stopPropagation();
                        setCoverFromGallery(img);
                      }}
                    >
                      设为封面
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {:else if !loadingImages}
          <p class="lm-hint">该 Mod 目录内暂无其他图片</p>
        {/if}
        <div class="flex flex-wrap items-center gap-2 mt-2.5">
          <button type="button" class="lm-outline" title="从本地选择图片更换封面" disabled={isExternal || busy} onclick={pickCustomCover}>
            <IconUpload size={13} />
            <span>本地封面</span>
          </button>
          {#if mod.cover_image}
            <button type="button" class="lm-outline" title="恢复默认封面探测" disabled={isExternal || busy} onclick={resetCover}>
              <IconRefresh size={13} />
              <span>恢复默认</span>
            </button>
          {/if}
        </div>
      </section>
    </div>

    {#if confirming}
      <footer class="lm-confirm">
        <p>{isExternal ? "确定要断开此外部 Mod 吗？源文件不会被删除。" : "确定要彻底卸载此 Mod 吗？所有相关文件将被物理删除。"}</p>
        <div class="flex items-center gap-2 justify-end">
          <button type="button" class="lm-outline" onclick={() => (confirming = false)}>取消</button>
          <button type="button" class="lm-solid" disabled={busy} onclick={confirmUninstall}>
            {isExternal ? "确认断开" : "确定删除"}
          </button>
        </div>
      </footer>
    {:else}
      <footer>
        <div class="flex items-center gap-1.5">
          <CategoryMenu {categories} current={mod.category_id} label={`移到分类 ${mod.name}`} showLabel onpick={(catId: number | null) => onmove(catId)} />
          <button type="button" class="lm-outline" title="在文件资源管理器中打开" disabled={sourceOffline} onclick={openModFolder}>
            <IconFolderOpen size={14} />
            <span>打开目录</span>
          </button>
        </div>
        <button
          type="button"
          class="lm-plain lm-danger"
          title={mutationLocked ? `游戏运行期间暂不支持${isExternal ? "断开连接" : "卸载"}` : (isExternal ? "断开外部连接（不删除源文件）" : "彻底删除此 Mod")}
          aria-label={`卸载 ${mod.name}`}
          disabled={mutationLocked || pending}
          onclick={() => (confirming = true)}
        >
          <IconTrash size={14} />
          <span>{isExternal ? "断开连接" : "卸载"}</span>
        </button>
      </footer>
    {/if}
  {:else}
    <div class="lm-empty lm-inspector-empty">
      <IconPackage size={40} />
      <h2>未选中 Mod</h2>
    </div>
  {/if}
</div>
<!-- 🌟 现代专业级画廊 Lightbox 查看器（纯暗房影院模式，亮/暗主题完全一致） -->
{#if lightboxOpen}
  {@const currentImg = currentActiveImage}
  {@const imgSrc = currentImg ? currentImg.data_url : activeFallbackImage}
  {#if imgSrc}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      use:portal
      class="fixed inset-0 w-screen h-screen z-[9999] bg-neutral-950/95 backdrop-blur-2xl flex flex-col justify-between select-none overflow-hidden"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
    >
      <!-- 1. 顶部悬浮工具栏 -->
      <div class="relative z-30 flex items-center justify-between p-4 px-6 bg-gradient-to-b from-black/90 via-black/50 to-transparent">
        <!-- 左侧信息区 -->
        <div class="flex items-center gap-3 text-white">
          {#if images.length > 1}
            <span class="px-2.5 py-1 radius-pill text-xs font-mono font-bold bg-white/15 backdrop-blur-md text-white border border-white/10">
              {activeImageIndex + 1} / {images.length}
            </span>
          {/if}
          <div class="flex flex-col">
            <span class="text-sm font-semibold truncate max-w-[280px] sm:max-w-md text-white" title={currentImg?.filename || mod?.name}>
              {currentImg?.filename || mod?.name}
            </span>
            <div class="flex items-center gap-2 text-[11px] text-white/70">
              {#if currentImg?.width && currentImg?.height}
                <span>{currentImg.width} × {currentImg.height}</span>
                <span>•</span>
              {/if}
              {#if currentImg?.size_bytes}
                <span>{fmtSize(currentImg.size_bytes)}</span>
              {/if}
              {#if currentImg?.is_cover}
                <span class="text-amber-400 font-bold">★ 当前封面</span>
              {/if}
            </div>
          </div>
        </div>

        <!-- 中间缩放控制 -->
        <div class="hidden md:flex items-center gap-1 bg-neutral-900/90 border border-white/15 px-2 py-1 radius-pill shadow-xl text-white">
          <button
            class="w-7 h-7 grid place-items-center text-white/80 hover:text-white hover:bg-white/15 rounded cursor-pointer transition-colors"
            title="缩小 (-)"
            onclick={() => {
              zoom = Math.max(0.5, zoom - 0.25);
              if (zoom <= 1) pan = { x: 0, y: 0 };
            }}
          >
            -
          </button>
          <button
            class="px-2 h-7 text-xs font-mono text-white/90 hover:text-white hover:bg-white/15 rounded cursor-pointer transition-colors"
            title="双击图片也可快速缩放"
            onclick={handleDblClick}
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            class="w-7 h-7 grid place-items-center text-white/80 hover:text-white hover:bg-white/15 rounded cursor-pointer transition-colors"
            title="放大 (+)"
            onclick={() => (zoom = Math.min(5, zoom + 0.25))}
          >
            +
          </button>
          <button
            class="px-2 h-7 text-xs text-white/80 hover:text-white hover:bg-white/15 rounded cursor-pointer transition-colors"
            title="重置缩放 (0)"
            onclick={() => {
              zoom = 1;
              pan = { x: 0, y: 0 };
            }}
          >
            复位
          </button>
        </div>

        <!-- 右侧操作栏 -->
        <div class="flex items-center gap-2">
          {#if currentImg && !currentImg.is_cover && !isExternal}
            <button
              class="h-8 px-3.5 radius-pill text-xs font-semibold bg-white text-black hover:bg-white/90 cursor-pointer flex items-center gap-1 shadow-lg transition-transform hover:scale-105"
              onclick={() => setCoverFromGallery(currentImg)}
            >
              ★ 设为封面
            </button>
          {:else if mod?.cover_image && !isExternal}
            <button
              class="h-8 px-3.5 radius-pill text-xs font-medium bg-neutral-900/90 border border-white/15 text-white hover:bg-neutral-800 cursor-pointer flex items-center gap-1 transition-transform hover:scale-105"
              onclick={resetCover}
            >
              ↺ 恢复默认
            </button>
          {/if}

          <button
            class="w-8 h-8 radius-pill bg-neutral-900/90 border border-white/15 grid place-items-center text-white/80 hover:text-white hover:bg-neutral-800 cursor-pointer transition-transform hover:scale-105"
            title="在文件夹中打开此 Mod"
            onclick={openModFolder}
          >
            <IconFolderOpen size={14} />
          </button>

          <button
            class="w-8 h-8 radius-pill bg-neutral-900/90 border border-white/15 grid place-items-center text-white/90 hover:text-red-400 hover:bg-neutral-800 cursor-pointer transition-transform hover:scale-105"
            title="关闭 (Esc)"
            onclick={() => (lightboxOpen = false)}
          >
            <IconClose size={13} />
          </button>
        </div>
      </div>

      <!-- 2. 中间大图展示区（支持左右切换、滚轮无级缩放、双击与拖拽） -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="relative flex-1 flex items-center justify-center overflow-hidden p-6 select-none"
        onwheel={handleWheel}
        onmousedown={handleMouseDown}
        ondblclick={handleDblClick}
        style="cursor: {zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in'}"
      >
        <!-- 左右翻页大箭头按钮 -->
        {#if images.length > 1}
          <button
            class="absolute left-6 z-30 w-12 h-12 radius-pill bg-neutral-900/90 border border-white/15 text-white hover:bg-neutral-800 hover:scale-110 active:scale-95 transition-all grid place-items-center cursor-pointer shadow-2xl"
            title="上一张 (← 或 A)"
            onclick={(e) => {
              e.stopPropagation();
              prevImage();
            }}
          >
            <IconChevronRight size={20} class="rotate-180" />
          </button>

          <button
            class="absolute right-6 z-30 w-12 h-12 radius-pill bg-neutral-900/90 border border-white/15 text-white hover:bg-neutral-800 hover:scale-110 active:scale-95 transition-all grid place-items-center cursor-pointer shadow-2xl"
            title="下一张 (→ 或 D)"
            onclick={(e) => {
              e.stopPropagation();
              nextImage();
            }}
          >
            <IconChevronRight size={20} />
          </button>
        {/if}

        <!-- 背景极光氛围漫反射 -->
        <img
          src={imgSrc}
          alt=""
          class="absolute inset-0 w-full h-full object-cover blur-3xl scale-125 opacity-25 pointer-events-none"
          draggable="false"
        />

        <!-- 高清图像主体（自适应竖屏与横屏） -->
        <img
          src={imgSrc}
          alt={currentImg?.filename || "大图预览"}
          class="relative max-w-[92vw] max-h-[82vh] object-contain rounded-lg drop-shadow-2xl pointer-events-none select-none will-change-transform z-10"
          style="transform: translate3d({pan.x}px, {pan.y}px, 0) scale({zoom}); transform-origin: center center; transition: {isDragging ? 'none' : 'transform 0.15s cubic-bezier(0.2, 0, 0, 1)'};"
          draggable="false"
        />
      </div>

      <!-- 3. 底部图集缩略图导航条（Strip） -->
      {#if images.length > 1}
        <div class="relative z-30 p-3 px-6 bg-gradient-to-t from-black/90 via-black/50 to-transparent flex items-center justify-center">
          <div class="flex items-center gap-2 overflow-x-auto max-w-4xl p-1.5 radius-pill bg-neutral-900/90 border border-white/15 shadow-xl">
            {#each images as thumbImg, idx (thumbImg.relative_path || idx)}
              <button
                class="relative w-12 h-12 radius-card overflow-hidden shrink-0 cursor-pointer transition-all hover:scale-105"
                style={idx === activeImageIndex
                  ? "box-shadow: 0 0 0 2px var(--accent), 0 0 12px var(--accent); opacity: 1;"
                  : "opacity: 0.45;"}
                title={thumbImg.filename}
                onclick={() => openLightboxByIndex(idx)}
              >
                <img src={thumbImg.data_url} alt="" class="w-full h-full object-cover" />
                {#if thumbImg.is_cover}
                  <span class="absolute top-0.5 right-0.5 text-[8px] text-amber-400 font-bold">★</span>
                {/if}
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .lm-inspector.lm-overlay {
    max-width: 100%;
  }
  .lm-inspector:not(.lm-overlay) {
    max-width: calc(100% - 280px);
  }
  .lm-info-noart {
    margin-bottom: 14px;
    padding: 26px 0;
  }
  .lm-info-notice {
    margin-top: 12px;
  }
  .lm-titleedit {
    width: 26px;
    height: 26px;
    opacity: 0;
    color: var(--lm-sub);
    flex: none;
  }
  .lm-modname:hover .lm-titleedit,
  .lm-modname:focus-within .lm-titleedit {
    opacity: 1;
  }
  .lm-hint {
    margin-top: 8px;
    font-size: 12px;
    color: var(--lm-sub);
    line-height: 1.5;
  }
  .lm-kv-path span:last-child {
    max-width: 62%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-keyrow {
    align-items: center;
    margin-bottom: 0;
    padding: 6px 8px;
    border-radius: 7px;
    background: var(--lm-hover);
  }
  .lm-keyinfo {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
    color: var(--lm-ink);
  }
  .lm-keyinfo b {
    font-size: 12px;
    font-family: ui-monospace, "Cascadia Mono", monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-keyinfo small {
    font-size: 11px;
    color: var(--lm-sub);
    white-space: nowrap;
  }
  .lm-keycaps {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }
  .lm-gallerygrid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .lm-thumb {
    position: relative;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: 8px;
    cursor: pointer;
    background: var(--lm-hover);
    box-shadow: inset 0 0 0 1px var(--lm-line);
  }
  .lm-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .lm-thumbcover {
    position: absolute;
    top: 4px;
    left: 4px;
    font-size: 9px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 99px;
    background: var(--lm-warn);
    color: var(--lm-canvas);
  }
  .lm-thumbhover {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 4px;
    background: #000a;
    opacity: 0;
    transition: opacity 0.14s;
  }
  .lm-thumb:hover .lm-thumbhover,
  .lm-thumb:focus-within .lm-thumbhover {
    opacity: 1;
  }
  .lm-thumbname {
    font-size: 9px;
    color: white;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-thumbset {
    align-self: flex-end;
    font-size: 9px;
    padding: 2px 6px;
    border-radius: 99px;
    background: white;
    color: #111;
    font-weight: 600;
  }
  .lm-confirm {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .lm-confirm p {
    font-size: 12px;
    color: var(--lm-bad);
    line-height: 1.5;
  }
  .lm-inspector-empty {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px;
    color: var(--lm-sub);
  }
  .lm-inspector-empty h2 {
    color: var(--lm-sub);
  }
</style>
