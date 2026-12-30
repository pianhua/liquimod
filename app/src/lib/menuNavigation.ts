const movementKeys = ["ArrowDown", "ArrowUp", "Home", "End"];

/** 将按钮中心投影到菜单靠近它的边上，沿窗口边缘避让时也使用最终位置。 */
export function menuOrigin(trigger: DOMRect, left: number, width: number, above: boolean) {
  const x = Math.max(0, Math.min(width, trigger.left + trigger.width / 2 - left));
  return `${x}px ${above ? "100%" : "0%"}`;
}

/** 只遍历本级菜单，跳过分隔线、禁用项和嵌套子菜单。 */
export function focusMenuItem(menu: HTMLElement | null, key = "Home"): boolean {
  if (!menu || !movementKeys.includes(key)) return false;
  const options = [...menu.querySelectorAll<HTMLButtonElement>("button:enabled")]
    .filter((item) => item.closest('[role="menu"]') === menu);
  if (!options.length) return false;

  const current = options.indexOf(document.activeElement as HTMLButtonElement);
  const last = options.length - 1;
  let next = 0;
  switch (key) {
    case "End": next = last; break;
    case "ArrowDown": next = current === last ? 0 : current + 1; break;
    case "ArrowUp": next = current <= 0 ? last : current - 1; break;
  }
  const target = options[next];
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  return true;
}
