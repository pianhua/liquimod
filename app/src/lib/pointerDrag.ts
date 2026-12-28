/**
 * 只允许发起拖动的指针提交。系统取消、窗口失焦、Esc 和组件卸载都只回滚预览。
 * 返回的取消函数可重复调用，用于跨视图清理。
 */
export function trackPointerDrag(
  start: PointerEvent,
  move: (event: PointerEvent) => void,
  finish: (release: PointerEvent | null) => void,
): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  const previous = document.body.style.userSelect;
  document.body.style.userSelect = "none";

  function end(release: PointerEvent | null) {
    if (signal.aborted) return;
    controller.abort();
    document.body.style.userSelect = previous;
    finish(release);
  }

  const cancel = () => end(null);
  window.addEventListener("pointermove", (event) => {
    if (event.pointerId === start.pointerId) move(event);
  }, { signal });
  window.addEventListener("pointerup", (event) => {
    if (event.pointerId === start.pointerId) end(event);
  }, { signal });
  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === start.pointerId) cancel();
  }, { signal });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  }, { signal, capture: true });
  return cancel;
}
