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
