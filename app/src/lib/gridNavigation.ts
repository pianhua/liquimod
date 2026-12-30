/** 只移动当前列表的焦点，组合键、输入法、卡片内的表单控件仍有各自的键盘行为。 */
export function navigateGrid(
  event: KeyboardEvent,
  grid: HTMLElement,
  selector: string,
  selected?: HTMLElement | null,
): HTMLElement | undefined {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  if (!(event.target instanceof HTMLElement)) return;
  const current = event.target === event.currentTarget
    ? selected
    : event.target.matches(".lm-choose") ? event.target.closest<HTMLElement>(selector) : event.target;
  if (!current?.matches(selector)) return;

  const items = Array.from(grid.querySelectorAll<HTMLElement>(selector));
  const index = items.indexOf(current);
  if (index < 0) return;
  const list = grid.classList.contains("lm-listing");
  let next = index;
  switch (event.key) {
    case "Home": next = 0; break;
    case "End": next = items.length - 1; break;
    case "ArrowLeft":
    case "ArrowRight":
      if (list) return;
      next += event.key === "ArrowRight" ? 1 : -1;
      break;
    case "ArrowUp":
    case "ArrowDown": {
      // 由浏览器给出当前列数，响应紧凑模式、侧栏收起及拖动分栏后的重新排版。
      const columns = list ? 1 : getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
      next += event.key === "ArrowDown" ? columns : -columns;
      if (list) {
        next = (next + items.length) % items.length;
      } else {
        const lastRow = Math.floor((items.length - 1) / columns);
        if (next < 0 || Math.floor(next / columns) > lastRow) next = index;
      }
    }
  }
  event.preventDefault();
  const target = items[Math.max(0, Math.min(next, items.length - 1))];
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  return target;
}

export function cardNavigation(grid: HTMLElement, selector = ".lm-cardbody") {
  const navigate = (event: KeyboardEvent) => navigateGrid(event, grid, selector);
  grid.addEventListener("keydown", navigate);
  return { destroy: () => grid.removeEventListener("keydown", navigate) };
}

// 等写入完成时用户可能已转向别处。只在原交互仍有效时恢复焦点。
function trackFocusIntent() {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  for (const event of ["pointerdown", "wheel", "focusin"]) {
    window.addEventListener(event, cancel, { capture: true, passive: true, signal: controller.signal });
  }
  return () => {
    if (controller.signal.aborted) return false;
    cancel();
    return true;
  };
}

export function rememberFavoriteFocus(button: HTMLButtonElement) {
  const library = button.closest(".lm-library");
  const card = button.closest(".lm-character");
  if (!library || !card || document.activeElement !== button) return;
  const neighbors = [card.nextElementSibling, card.previousElementSibling];
  const stillHere = trackFocusIntent();
  return () => {
    if (!stillHere() || !library.isConnected || !library.getClientRects().length) return;
    if (document.activeElement !== button && document.activeElement !== document.body) return;
    // 在「我的收藏」取消收藏会移除整张卡片，最后一项消失后落到空状态的操作上。
    const next = library.contains(button) ? button
      : neighbors.find((item) => item && library.contains(item))?.querySelector<HTMLElement>(".lm-favorite:enabled")
        ?? library.querySelector<HTMLElement>(".lm-cardbody, .lm-empty button");
    if (!next) return;
    next.focus({ preventScroll: true });
    (next.closest(".lm-character") ?? next).scrollIntoView({ block: "nearest", inline: "nearest" });
  };
}

/**
 * 禁用提交中的开关、排序移动节点都会让 WebView 把焦点还给 body。
 * 只恢复发起操作的控件。若当前筛选移除了它，优先使用原来的下一项，再回退到上一项。
 */
export function rememberModFocus(container: HTMLElement | null, id: number) {
  const source = document.activeElement;
  if (!container || !(source instanceof HTMLElement)) return;
  const row = source.closest<HTMLElement>(`[data-mod-id="${id}"]`);
  const inspector = source.closest<HTMLElement>(`[data-inspected-mod="${id}"]`);
  const inRow = row && container.contains(row);
  const inDetail = inspector && source.matches('[role="switch"]');
  if (!inRow && !inDetail) return;

  const neighbors = [row?.nextElementSibling, row?.previousElementSibling];
  const stillHere = trackFocusIntent();

  return (active = true) => {
    if (!stillHere() || !active || !container.isConnected) return;
    if (document.activeElement !== source && document.activeElement !== document.body) return;

    // 详情面板可能已经复用了同一个开关来展示另一个 Mod。
    const changed = inspector && inspector.dataset.inspectedMod !== String(id);
    let next: HTMLElement | null = null;
    if (source.isConnected && !changed && !source.matches(":disabled")) {
      next = source;
    } else if (inspector?.isConnected) {
      next = inspector.querySelector<HTMLElement>(".lm-caption button");
    } else if (row?.isConnected) {
      next = row;
    } else {
      const neighbor = neighbors.find((el) => el && container.contains(el));
      next = neighbor instanceof HTMLElement ? neighbor
        : container.querySelector<HTMLElement>("[data-mod-id], .lm-empty button");
    }
    if (!next) return;
    next.focus({ preventScroll: true });
    (next.closest<HTMLElement>("[data-mod-id]") ?? next)
      .scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (next === document.activeElement && next.dataset.modId) return Number(next.dataset.modId);
  };
}
