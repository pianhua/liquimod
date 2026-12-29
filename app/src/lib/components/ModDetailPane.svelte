<script lang="ts">
  import { untrack } from "svelte";
  import { currentManagement } from "$lib/management/store.svelte";
  import { displayChord } from "$lib/management/keys";
  import { currentLibrary } from "$lib/libraryContext";
  import { currentTags } from "$lib/tagStore.svelte";
  import {
    api,
    type CategoryDto,
    type CharacterSummary,
    type ModDto,
    type ModKeyBindingDto,
    type ModImageDto,
  } from "$lib/api";
  import { toast, toastError } from "$lib/toast.svelte";
  import ModPreview from "./ModPreview.svelte";
  import ModLightbox from "./ModLightbox.svelte";
  import { fmtSize } from "$lib/modFormat";
  import InlineNotice from "./InlineNotice.svelte";
  import Toggle from "./Toggle.svelte";
  import CategoryMenu from "./CategoryMenu.svelte";
  import { open } from "@tauri-apps/plugin-dialog";
  import { pushEscHandler } from "$lib/esc";
  import {
    IconFolderOpen,
    IconTag,
    IconTrash,
    IconPencil,
    IconPackage,
    IconClose,
    IconKeyboard,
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

  let coverRequest = 0;
  let lightboxOpen = $state(false);
  let activeImageIndex = $state(0);
  let activeFallbackImage = $state<string | null>(null);
  const management = currentManagement();
  const library = currentLibrary();
  const conflicts = $derived(mod && mod.enabled && management?.conflicts?.revision === library?.revision
    ? management?.conflicts?.hits.get(mod.id) : undefined);
  let keys = $state<ModKeyBindingDto[]>([]);
  let loadingKeys = $state(false);
  let images = $state<ModImageDto[]>([]);
  let loadingImages = $state(false);
  let galleryError = $state("");
  let galleryRequest = 0;

  let noteDraft = $state("");
  let savingNote = $state(false);

  async function loadGallery(id: number) {
    const request = ++galleryRequest;
    loadingImages = true;
    galleryError = "";
    try {
      const result = await api.getModImages(id);
      if (request !== galleryRequest || id !== mod?.id) return;
      images = Array.isArray(result) ? result : [];
      return images;
    } catch (error) {
      if (request !== galleryRequest || id !== mod?.id) return;
      galleryError = String(error);
    } finally {
      if (request === galleryRequest) loadingImages = false;
    }
  }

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
  let closeButton = $state<HTMLButtonElement>();

  $effect(() => {
    if (overlay && closeButton) closeButton.focus({ preventScroll: true });
  });
  $effect(() => {
    const id = modId;
    confirming = false;
    renaming = false;
    coverRequest++;
    lightboxOpen = false;
    activeFallbackImage = null;
    images = [];
    galleryError = "";
    untrack(() => {
      noteDraft = mod?.note || "";
    });

    if (id == null) loadingImages = false;
    else void loadGallery(id);
    return () => { galleryRequest++; };
  });

  $effect(() => {
    const id = modId;
    void management?.keyRevision;
    let active = true;
    keys = [];
    if (id == null) { loadingKeys = false; return; }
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

    return () => { active = false; };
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
    if (e.isComposing) return;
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
      onmodchange?.(targetId, { thumb: newThumb });
      const updatedImgs = await loadGallery(targetId);
      if (mod?.id !== targetId) return;
      const cover = updatedImgs?.find((image) => image.is_cover);
      if (cover) onmodchange?.(targetId, { cover_image: cover.relative_path });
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
      onmodchange?.(targetId, { thumb: newThumb, cover_image: img.relative_path });
      await loadGallery(targetId);
      if (mod?.id !== targetId) return;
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
      onmodchange?.(targetId, { thumb: newThumb, cover_image: null });
      await loadGallery(targetId);
      if (mod?.id !== targetId) return;
      toast("已恢复 Mod 默认封面");
    } catch (e) {
      if (mod?.id === targetId) toastError(String(e));
    } finally {
      busy = false;
    }
  }

  async function openCoverLightbox() {
    if (!mod) return;
    if (images.length) {
      openLightboxByIndex(Math.max(0, images.findIndex((img) => img.is_cover)));
      return;
    }
    const target = mod.id;
    const request = ++coverRequest;
    const cover = await api.getModCoverImage(target).catch(() => null);
    if (mod?.id !== target || request !== coverRequest) return;
    if (images.length) {
      openLightboxByIndex(Math.max(0, images.findIndex((img) => img.is_cover)));
      return;
    }
    activeImageIndex = 0;
    activeFallbackImage = cover || mod.thumb;
    lightboxOpen = Boolean(activeFallbackImage);
  }

  function openLightboxByIndex(idx: number) {
    coverRequest++;
    activeImageIndex = idx;
    activeFallbackImage = null;
    lightboxOpen = true;
  }

  function focusOn(el: HTMLElement) {
    el.focus();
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
  const tagStore = currentTags();
</script>

<div
  class="lm-inspector"
  data-inspected-mod={mod?.id}
  class:lm-overlay={overlay}
  style={width ? `width: ${width}px` : undefined}
>
  {#if mod}
    {#if onclose}
      <div class="lm-caption">
        <h2>Mod 详情</h2>
        <button bind:this={closeButton} type="button" class="lm-icon" title="关闭详情" aria-label="关闭详情" onclick={onclose}>
          <IconClose size={15} />
        </button>
      </div>
    {/if}

    <div class="lm-info">
      <ModPreview
        thumb={mod.thumb}
        name={mod.name}
        characterImage={character?.image}
        external={isExternal}
        onzoom={openCoverLightbox}
      />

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
          {#if !library?.resourceOnly}<small class:lm-enabled={mod.enabled}>{mod.enabled ? "已启用" : "未启用"}</small>{/if}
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

      {#if tagStore}
        {@const tags = tagStore.byMod.get(mod.id)}
        <section class="mod-tags">
          <h3>
            <span>标签</span>
            <button class="lm-plain" type="button" onclick={() => tagStore.openEdit([mod])}>
              <IconTag size={14} />
              {tags?.length ? "编辑标签" : "添加标签"}
            </button>
          </h3>
          {#if tags?.length}
            <div class="tag-list">
              {#each tags as tag (tag.id)}<span>{tag.name}</span>{/each}
            </div>
          {:else if tagStore.error}
            <small>无法读取标签</small>
          {/if}
        </section>
      {/if}

      {#if !library?.resourceOnly && mod.variants && mod.variants.length > 0}
        <section>
          <h3>
            <span>外观变体</span>
            <small>{mod.variants.length} 个选项</small>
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

      {#if conflicts?.length}
        <section aria-label="最近一次冲突检查">
          <h3>最近一次冲突检查</h3>
          <p class="lm-warning">与其他已启用项重复 · {conflicts.slice(0, 3).join("、")}{conflicts.length > 3 ? " 等 " + conflicts.length + " 组" : ""}</p>
          <small>在诊断中心复核，启停不受限制。</small>
        </section>
      {/if}
      <section>
        <h3>
          <span>切换按键</span>
          {#if management && modId != null && keys.length}
            <button type="button" class="manage-keys" onclick={() => modId != null && management.open("keys", [modId])}>按键管理</button>
          {/if}
          <small>{loadingKeys ? "扫描中…" : keys.length > 0 ? `${keys.length} 组按键` : ""}</small>
        </h3>
        {#if keys.length > 0}
          <div class="flex flex-col gap-1.5">
            {#each keys as k, i (`${k.section}_${k.key}_${i}`)}
              <div class="lm-kv lm-keyrow">
                <span class="lm-keyinfo">
                  {#if k.alias}
                    <b>{k.alias}</b><small>{k.variable ?? k.section}</small>
                  {:else if k.variable}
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
                  {#if k.formatted_key}<kbd title={k.key}>{displayChord(k.formatted_key)}</kbd>{/if}
                  {#if k.formatted_back}<span>{k.formatted_key ? "/" : "回退"}</span><kbd title={k.back ?? ""}>{displayChord(k.formatted_back)}</kbd>{/if}
                </span>
              </div>
            {/each}
          </div>
        {:else if !loadingKeys}
          <p class="lm-hint">未读取到可识别的 INI 切换按键。</p>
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
            if (!e.isComposing && e.key === "Enter" && !e.shiftKey) {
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
              <div class="lm-thumb">
                <button
                  class="lm-thumb-open"
                  type="button"
                  aria-label={`预览 ${img.filename}`}
                  title={`${img.filename}${img.width && img.height ? ` (${img.width}×${img.height})` : ""} · 放大预览`}
                  onclick={() => openLightboxByIndex(i)}
                >
                  <img src={img.data_url} alt="" draggable="false" loading="lazy" />
                  {#if img.is_cover}<span class="lm-thumbcover">★ 封面</span>{/if}
                  <span class="lm-thumbname">{img.filename}</span>
                </button>
                {#if !img.is_cover && !isExternal}
                  <button type="button" class="lm-thumbset" disabled={busy} onclick={() => setCoverFromGallery(img)}>
                    设为封面
                  </button>
                {/if}
              </div>
            {/each}
          </div>
        {:else if !loadingImages && !galleryError}
          <p class="lm-hint">该 Mod 目录内暂无其他图片</p>
        {/if}
        {#if galleryError}
          <div class="gallery-error" role="status">
            <span title={galleryError}>图集加载失败</span>
            <button type="button" class="lm-outline" onclick={() => mod && loadGallery(mod.id)}>重试加载图集</button>
          </div>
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
        <p>{isExternal ? "确定要断开此外部 Mod 吗？源文件不会被删除。" : "确定要卸载此 Mod 吗？可在「仓库管理 → 回收站」恢复。"}</p>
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
          title={mutationLocked ? `游戏运行期间暂不支持${isExternal ? "断开连接" : "卸载"}` : (isExternal ? "断开外部连接（不删除源文件）" : "卸载并移入回收站")}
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

{#if lightboxOpen && mod}
  <ModLightbox
    {mod}
    {images}
    initialIndex={activeImageIndex}
    fallback={activeFallbackImage}
    {busy}
    onopen={openModFolder}
    oncover={setCoverFromGallery}
    onreset={resetCover}
    onclose={() => (lightboxOpen = false)}
  />
{/if}

<style>
  button.manage-keys { color: var(--lm-accent); font-size: 12px; margin-left: auto; padding: 2px 4px; }
  button.manage-keys:hover { text-decoration: underline; }
  .mod-tags h3 { margin: -4px 0; }
  .mod-tags button { height: 28px; padding-inline: 8px; border-radius: var(--lm-pill); font-size: 12px; color: var(--lm-accent); }
  .tag-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .tag-list span {
    max-width: 100%; padding: 3px 10px; border-radius: var(--lm-pill); background: var(--lm-tint);
    font-size: 12px; color: var(--lm-text); overflow-wrap: anywhere;
  }
  .lm-inspector.lm-overlay {
    max-width: 100%;
  }
  .lm-inspector:not(.lm-overlay) {
    max-width: calc(100% - 280px);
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
    border-radius: var(--lm-r);
    background: var(--lm-tint);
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
  .gallery-error {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    color: var(--lm-warn);
  }
  .lm-gallerygrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
    gap: 8px;
  }
  .lm-thumb {
    position: relative;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: var(--lm-r);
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
    border-radius: var(--lm-pill);
    background: var(--lm-warn);
    color: var(--lm-canvas);
  }
  .lm-thumb-open { width: 100%; height: 100%; border-radius: inherit; }
  .lm-thumb-open:focus-visible { outline-offset: -3px; }
  .lm-thumbname, .lm-thumbset {
    position: absolute;
    left: 5px;
    right: 5px;
    opacity: 0;
    transition: opacity .14s;
  }
  .lm-thumb:is(:hover, :focus-within) :is(.lm-thumbname, .lm-thumbset) { opacity: 1; }
  .lm-thumb:is(:hover, :focus-within) img { filter: brightness(.4); }
  .lm-thumb:is(:hover, :focus-within) .lm-thumbcover { opacity: 0; }
  .lm-thumbname {
    top: 5px;
    font-size: 11px;
    text-align: left;
    color: white;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-thumbset {
    bottom: 5px;
    padding: 4px;
    border-radius: 6px;
    font-size: 11px;
    color: var(--lm-ink);
    background: var(--lm-raise);
    pointer-events: none;
  }
  .lm-thumb:is(:hover, :focus-within) .lm-thumbset { pointer-events: auto; }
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
