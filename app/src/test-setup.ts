import "@testing-library/jest-dom/vitest";

// jsdom 不做布局。允许 Svelte 注册宽度监听，实际分栏宽度由浏览器回归检查覆盖。
if (typeof ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

type SimpleAnimation = {
  onfinish: (() => void) | null;
  effect: unknown;
  playState: string;
  currentTime: number;
  cancel: () => void;
  finish: () => void;
  pause: () => void;
  play: () => void;
  reverse: () => void;
  commitStyles: () => void;
  addEventListener: () => void;
  removeEventListener: () => void;
};

if (typeof Element !== "undefined" && !Element.prototype.animate) {
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    value(this: Element): SimpleAnimation {
      const animation: SimpleAnimation = {
        onfinish: null,
        effect: null,
        playState: "finished",
        currentTime: 0,
        cancel() {},
        finish() {},
        pause() {},
        play() {},
        reverse() {},
        commitStyles() {},
        addEventListener() {},
        removeEventListener() {},
      };
      queueMicrotask(() => {
        const cb = animation.onfinish;
        animation.onfinish = null;
        cb?.();
      });
      return animation;
    },
  });
}

if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    if (this.open) return;
    this.setAttribute("open", "");
  };
}
if (typeof HTMLDialogElement !== "undefined" && !HTMLDialogElement.prototype.close) {
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}
