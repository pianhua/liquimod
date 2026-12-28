const movementKeys = ["ArrowDown", "ArrowUp", "Home", "End"];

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
