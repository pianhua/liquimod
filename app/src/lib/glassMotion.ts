import { cancelPortrait } from "./portraitMotion";
import { motionEnabled, reducedMotion } from "./theme";

const selection = [
  ".lm-navitem.lm-active", ".lm-el[aria-pressed=true]",
  ".lm-segment > button[aria-pressed=true]", ".lm-management nav [aria-current=page]",
].join(", ");
const surfaces = ".lm-portrait, .lm-history, .lm-utilities, .lm-primary:enabled, .lm-pair, .lm-collection-tools .lm-plain";

// 只移动按钮的底片。直接读同一批 DOM 更新中取消选中的按钮，键盘与指针共用一条路径。
function followSelection() {
  const moving = new Map<Element, Animation>();
  function track(key: Element, animation: Animation) {
    moving.get(key)?.cancel();
    moving.set(key, animation);
    animation.onfinish = animation.oncancel = () => {
      if (moving.get(key) === animation) moving.delete(key);
    };
  }

  const observer = new MutationObserver((records) => {
    for (const { target, oldValue } of records) {
      if (!(target instanceof HTMLButtonElement) || !target.isConnected) continue;
      // 只响应这次写入成功后的状态变化，载入已收藏卡片或请求失败时不重播。
      if (target.classList.contains("lm-favorite")) {
        if (oldValue === "false" && target.matches('[aria-pressed="true"][aria-busy="true"]')) {
          const icon = target.querySelector("svg");
          if (icon) track(icon, icon.animate([
            { scale: ".72" }, { scale: "1.24", offset: .38 }, { scale: ".96", offset: .72 }, { scale: "1" },
          ], { id: "lm-heart", duration: 360, easing: "ease-out" }));
          track(target, target.animate([
            { transform: "scale(.45)", opacity: 0 },
            { transform: "scale(.8)", opacity: .84, offset: .3 },
            { transform: "scale(1.24)", opacity: 0 },
          ], { id: "lm-heart-ring", pseudoElement: "::after", duration: 340, easing: "ease-out" }));
        } else {
          moving.get(target)?.cancel();
        }
        continue;
      }
      if (oldValue !== "true" && oldValue !== "page") continue;
      if (target.matches(selection)) continue;
      const group = target.closest(".lm-nav, .lm-subnav, .lm-elements, .lm-segment, .lm-management nav");
      const next = group?.querySelector(selection);
      if (!group || !next) continue;

      const from = target.getBoundingClientRect();
      const to = next.getBoundingClientRect();
      if (!from.width || !to.width) continue;
      // 快速切换时从底片的当前位置接续，跨越长列表时只在目标附近出现。
      const previous = moving.get(group);
      const offset = previous ? new DOMMatrixReadOnly(getComputedStyle(target, "::before").transform) : null;
      let x = from.x + from.width / 2 - to.x - to.width / 2 + (offset?.e ?? 0);
      let y = from.y + from.height / 2 - to.y - to.height / 2 + (offset?.f ?? 0);
      const distance = Math.hypot(x, y);
      const far = distance > 240;
      if (far) {
        x *= 60 / distance;
        y *= 60 / distance;
      }
      const horizontal = Math.abs(x) > Math.abs(y);
      const width = from.width / to.width * (offset?.a ?? 1);
      const height = from.height / to.height * (offset?.d ?? 1);
      const animation = next.animate([
        { transform: `translate(${x}px, ${y}px) scale(${width}, ${height})`, opacity: far ? 0 : 1 },
        {
          offset: .44,
          transform: `translate(${x * .56}px, ${y * .56}px) scale(${horizontal ? 1.18 : .96}, ${horizontal ? .94 : 1.16})`,
          opacity: 1,
        },
        { transform: "none", opacity: 1 },
      ], {
        pseudoElement: "::before",
        duration: 320,
        easing: "cubic-bezier(.24,.82,.26,1)",
      });
      track(group, animation);
    }
  });
  observer.observe(document.body, {
    subtree: true,
    attributeFilter: ["aria-current", "aria-selected", "aria-pressed"],
    attributeOldValue: true,
  });
  return () => {
    observer.disconnect();
    for (const animation of moving.values()) animation.cancel();
    moving.clear();
  };
}

// 一个指针监听器，每帧只写入命中的小块表面。静止时没有计时器或渲染循环。
function followLight() {
  let frame = 0;
  let lit: HTMLElement | null = null;
  let x = 0;
  let y = 0;

  function clear() {
    if (!lit && !frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
    lit?.style.removeProperty("--lm-point");
    lit?.removeAttribute("data-lm-lit");
    lit = null;
  }

  function paint() {
    frame = 0;
    if (!lit?.isConnected) return clear();
    const { left, top, right, bottom } = lit.getBoundingClientRect();
    if (x < left || x >= right || y < top || y >= bottom) return clear();
    lit.style.setProperty("--lm-point", `${x - left}px ${y - top}px`);
    if (!lit.hasAttribute("data-lm-lit")) lit.setAttribute("data-lm-lit", "");
  }

  function move(event: PointerEvent) {
    const { target, pointerType, buttons, clientX, clientY } = event;
    if (pointerType === "touch" || buttons || !(target instanceof Element)) return clear();
    const surface = target.closest<HTMLElement>(surfaces);
    if (surface !== lit) clear();
    if (!surface) return;
    lit = surface;
    x = clientX;
    y = clientY;
    if (!frame) frame = requestAnimationFrame(paint);
  }

  document.addEventListener("pointermove", move, { passive: true });
  document.addEventListener("pointerleave", clear);
  document.addEventListener("pointercancel", clear);
  document.addEventListener("visibilitychange", clear);
  document.addEventListener("keydown", clear, true);
  document.addEventListener("scroll", clear, true);
  window.addEventListener("blur", clear);
  window.addEventListener("resize", clear);
  return () => {
    clear();
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerleave", clear);
    document.removeEventListener("pointercancel", clear);
    document.removeEventListener("visibilitychange", clear);
    document.removeEventListener("keydown", clear, true);
    document.removeEventListener("scroll", clear, true);
    window.removeEventListener("blur", clear);
    window.removeEventListener("resize", clear);
  };
}

// 只在主动切换时做快照。布局切换只为可见滚动区域做一组快照，不逐张截图。
export async function changeAppearance(apply: () => void, scope: "theme" | "library" = "theme") {
  if (!motionEnabled() || !document.startViewTransition
      || (scope === "library" && !CSS.supports("selector(:active-view-transition-type(library))"))) {
    apply();
    return;
  }
  const transition = document.startViewTransition(scope === "theme" ? apply : { types: [scope], update: apply });
  // 新过渡可能打断上一帧的截图。允许跳过动画，仍通过 updateCallbackDone 传递更新错误。
  void transition.ready.catch(() => undefined);
  await transition.updateCallbackDone;
}

export function glassMotion() {
  if (typeof matchMedia !== "function") return;
  const reduce = matchMedia(reducedMotion);
  const solid = matchMedia("(prefers-reduced-transparency: reduce)");
  let stopSelection: (() => void) | undefined;
  let stopLight: (() => void) | undefined;

  function update() {
    stopSelection?.();
    stopLight?.();
    if (reduce.matches) return cancelPortrait();
    if (typeof KeyframeEffect !== "undefined" && "pseudoElement" in KeyframeEffect.prototype) {
      stopSelection = followSelection();
    }
    if (!solid.matches) stopLight = followLight();
  }

  update();
  reduce.addEventListener("change", update);
  solid.addEventListener("change", update);
  return () => {
    reduce.removeEventListener("change", update);
    solid.removeEventListener("change", update);
    cancelPortrait();
    stopSelection?.();
    stopLight?.();
  };
}
