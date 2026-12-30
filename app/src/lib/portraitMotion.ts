import { tick } from "svelte";
import { motionEnabled } from "./theme";

const detailAvatar = ".lm-detail .lm-heading .lm-avatar";
const timing = { duration: 340, easing: "cubic-bezier(.25,.78,.26,1)" };
let stopReturn: (() => void) | undefined;

export function cancelPortrait() {
  stopReturn?.();
  document.querySelector(detailAvatar)?.getAnimations?.({ subtree: true })
    .filter((animation) => animation.id === "lm-portrait")
    .forEach((animation) => animation.cancel());
}

function frame(node: HTMLElement) {
  const rect = node.getBoundingClientRect();
  const style = getComputedStyle(node);
  // 快速后退时头像可能仍在缩小，以当前屏幕上的圆角为起点。
  const scale = style.transform === "none" ? 1 : new DOMMatrixReadOnly(style.transform).a;
  return {
    rect,
    top: parseFloat(style.borderTopLeftRadius) * scale,
    bottom: parseFloat(style.borderBottomLeftRadius) * scale,
  };
}

// 先缩小再穿过内容区，返回时靠近原位再展开。文字和按钮不随图片移动。
function fly(node: HTMLElement, from: ReturnType<typeof frame>, to: DOMRect, id: string) {
  const x = from.rect.x + from.rect.width / 2 - to.x - to.width / 2;
  const y = from.rect.y + from.rect.height / 2 - to.y - to.height / 2;
  const ratio = from.rect.width / to.width;
  const lift = Math.min(16, Math.hypot(x, y) * .04);
  const frames: Keyframe[] = [0, .25, .5, .75, 1].map((t) => {
    const scale = ratio > 1 ? 1 + (ratio - 1) * (1 - t) ** 2 : ratio + (1 - ratio) * t ** 2;
    const dy = y * (1 - t) - lift * 4 * t * (1 - t);
    return { transform: `translate(${x * (1 - t)}px, ${dy}px) scale(${scale})` };
  });
  const top = from.top / ratio;
  const bottom = from.bottom / ratio;
  frames[0].borderRadius = `${top}px ${top}px ${bottom}px ${bottom}px`;
  return node.animate(frames, { ...timing, id });
}

// 先执行原来的导航，不等图片或 IPC。
export async function openFromPortrait(portrait: HTMLElement, open: () => void) {
  if (!motionEnabled() || !portrait.offsetWidth) return open();
  stopReturn?.();
  const image = portrait.querySelector("img");
  if (!image?.naturalWidth) return open();
  const origin = frame(portrait);
  const zoom = getComputedStyle(image).scale;
  open();
  await tick();
  const avatar = document.querySelector<HTMLElement>(detailAvatar);
  if (!motionEnabled() || !avatar?.animate || !avatar.offsetWidth || avatar.querySelector("img")?.src !== image.src) return;
  fly(avatar, origin, avatar.getBoundingClientRect(), "lm-portrait");
  if (zoom !== "none" && zoom !== "1") {
    avatar.querySelector("img")?.animate([{ scale: zoom }, { scale: "1" }], { ...timing, id: "lm-portrait" });
  }
}

// 历史记录先恢复滚动和焦点。等待过久、图像变更或目标被裁切时不再补播。
export function preparePortraitReturn() {
  if (!motionEnabled()) return;
  const avatar = document.querySelector<HTMLElement>(detailAvatar);
  const image = avatar?.querySelector("img");
  if (!avatar?.animate || !avatar.offsetWidth || !image?.naturalWidth) return;
  const origin = frame(avatar);
  const started = performance.now();
  return (button: HTMLElement) => {
    const host = button.closest<HTMLElement>(".lm-main");
    const scroll = button.closest<HTMLElement>(".lm-library");
    const portrait = button.querySelector<HTMLElement>(".lm-portrait");
    const target = portrait?.querySelector("img");
    if (!host || !scroll || !portrait || !target || target.src !== image.src) return;
    if (!motionEnabled() || performance.now() - started > 180) return;
    const dest = portrait.getBoundingClientRect();
    const clip = scroll.getBoundingClientRect();
    if (!dest.width || dest.top < clip.top || dest.bottom > clip.bottom) return;

    // 图层位于滚动容器之外，只携带图片及配色，不复制控件、焦点或事件。
    stopReturn?.();
    const root = host.getBoundingClientRect();
    const layer = avatar.cloneNode(false) as HTMLElement;
    layer.className = "lm-portrait lm-returning";
    layer.inert = true;
    layer.setAttribute("aria-hidden", "true");
    layer.style.left = `${dest.left - root.left}px`;
    layer.style.top = `${dest.top - root.top}px`;
    layer.style.width = `${dest.width}px`;
    const surface = getComputedStyle(portrait);
    layer.style.borderRadius = surface.borderRadius;
    layer.style.background = surface.background;
    const copy = image.cloneNode(false) as HTMLImageElement;
    const style = getComputedStyle(target);
    copy.style.objectFit = style.objectFit;
    copy.style.objectPosition = style.objectPosition;
    copy.style.transform = style.transform;
    copy.style.padding = style.padding;
    layer.append(copy);
    host.append(layer);

    const flight = fly(layer, origin, dest, "lm-portrait-return");
    const reveal = target.animate([{ opacity: 0 }, { opacity: 0, offset: .88 }, { opacity: 1 }], timing);
    const controller = new AbortController();
    const top = scroll.scrollTop;
    const finish = () => {
      flight.onfinish = flight.oncancel = null;
      controller.abort();
      flight.cancel();
      reveal.cancel();
      layer.remove();
      stopReturn = undefined;
    };
    stopReturn = finish;
    flight.onfinish = flight.oncancel = finish;
    const options = { signal: controller.signal, capture: true, passive: true };
    scroll.addEventListener("scroll", () => { if (scroll.scrollTop !== top) finish(); }, options);
    for (const event of ["pointerdown", "keydown", "resize", "blur"]) {
      window.addEventListener(event, finish, options);
    }
  };
}
