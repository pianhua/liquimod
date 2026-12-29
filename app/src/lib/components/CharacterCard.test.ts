import { render, screen, fireEvent, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import CharacterCard from "./CharacterCard.svelte";
import { api, clearCharacterImageCache, type CharacterSummary } from "$lib/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function c(enabled: number, total = 3, over: Partial<CharacterSummary> = {}): CharacterSummary {
  return { internal_name: "Firefly", display_name: "流萤", image: null, total, enabled, ...over };
}

describe("CharacterCard", () => {
  it("多张立绘共享可见范围观察器，离屏和已卸载的卡片不会读取本地数据", async () => {
    clearCharacterImageCache();
    const reader = vi.spyOn(api, "getCharacterImageData").mockResolvedValue("custom.png");
    const onObserve = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    let notify: (target: Element, visible: boolean) => void;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
        notify = (target, isIntersecting) => callback([{ target, isIntersecting }]);
      }
      observe = onObserve;
      unobserve = unobserve;
      disconnect = disconnect;
    });
    const card = (image: string) => render(CharacterCard, {
      props: { character: c(0, 0, { image }), onclick: vi.fn() },
    });
    const first = card("near.png");
    const last = card("far.png");
    try {
      await waitFor(() => expect(onObserve).toHaveBeenCalledTimes(2));
      const near = first.container.querySelector("img")!;
      const far = last.container.querySelector("img")!;
      notify!(near, false);
      expect(reader).not.toHaveBeenCalled();
      notify!(near, true);
      await waitFor(() => expect(first.container.querySelector("img")).toHaveAttribute("src", "custom.png"));
      expect(unobserve).toHaveBeenCalledWith(near);
      expect(disconnect).not.toHaveBeenCalled();
      last.unmount();
      expect(unobserve).toHaveBeenCalledWith(far);
      expect(disconnect).toHaveBeenCalledOnce();
      notify!(far, true);
      expect(reader).toHaveBeenCalledOnce();
      expect(reader).toHaveBeenCalledWith("near.png", "Honkai", "character");
    } finally {
      first.unmount();
      if (last.container.firstChild) last.unmount();
      vi.unstubAllGlobals();
      reader.mockRestore();
      clearCharacterImageCache();
    }
  });

  it.each([["zzz", "ZZZ"], ["wuwa", "WuWa"]] as const)(
    "%s 无内置立绘也会在卡片进入视口时加载本地图鉴，同步后可重试",
    async (game, assetKey) => {
      clearCharacterImageCache();
      const reader = vi.spyOn(api, "getCharacterImageData")
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce("data:image/png;base64,AA==");
      let observed: Element | undefined;
      let notify: (visible: boolean) => void;
      const disconnect = vi.fn();
      vi.stubGlobal("IntersectionObserver", class {
        constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
          notify = (isIntersecting) => callback([{ target: observed, isIntersecting }]);
        }
        observe(target: Element) { observed = target; }
        unobserve() {}
        disconnect = disconnect;
      });
      const card = render(CharacterCard, {
        props: { character: c(0, 0, { image: "local.webp" }), game, onclick: vi.fn() },
      });
      try {
        expect(card.container.querySelector("img")).toBeNull();
        expect(observed).toBeInstanceOf(HTMLElement);
        notify!(false);
        expect(reader).not.toHaveBeenCalled();
        notify!(true);
        await waitFor(() => expect(reader).toHaveBeenCalledWith("local.webp", assetKey, "character"));
        expect(disconnect).toHaveBeenCalledOnce();
        expect(card.container.querySelector(".lm-noportrait")).toBeTruthy();
        clearCharacterImageCache();
        await waitFor(() => expect(card.container.querySelector("img"))
          .toHaveAttribute("src", "data:image/png;base64,AA=="));
        expect(reader).toHaveBeenCalledTimes(2);
        expect(card.container.querySelector(".lm-noportrait")).toBeNull();
      } finally {
        card.unmount();
        vi.unstubAllGlobals();
        reader.mockRestore();
        clearCharacterImageCache();
      }
    },
  );

  it("图鉴同步后刷新同名图片，坏图依次回退到内置图和占位", async () => {
    clearCharacterImageCache();
    const reader = vi.spyOn(api, "getCharacterImageData")
      .mockResolvedValueOnce("first.png")
      .mockResolvedValueOnce("updated.png");
    const { container, unmount } = render(CharacterCard, {
      props: { character: c(1, 2, { image: "firefly.png" }), onclick: vi.fn() },
    });
    const img = () => container.querySelector("img")!;
    try {
      await waitFor(() => expect(img()).toHaveAttribute("src", "first.png"));
      clearCharacterImageCache();
      await waitFor(() => expect(img()).toHaveAttribute("src", "updated.png"));
      await fireEvent.error(img());
      expect(img()).toHaveAttribute("src", "/hsr/images/firefly.png");
      await fireEvent.error(img());
      expect(img()).toBeNull();
      expect(container.querySelector(".lm-noportrait")).toBeTruthy();
    } finally {
      unmount();
      reader.mockRestore();
      clearCharacterImageCache();
    }
  });

  it("总数为 0 时显示横线", () => {
    render(CharacterCard, { props: { character: c(0, 0), onclick: () => {} } });
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("显示启用数 / 总数并强调分子", () => {
    const { container } = render(CharacterCard, { props: { character: c(1), onclick: () => {} } });
    const count = container.querySelector(".lm-count")!;
    expect(count.textContent?.replace(/\s+/g, "")).toBe("1/3");
    expect(count.classList.contains("lm-enabled")).toBe(true);
    expect(count.getAttribute("title")).toBe("已启用 1 个，共 3 个 Mod");
  });

  it("0 启用但有总数时不加启用强调", () => {
    const { container } = render(CharacterCard, { props: { character: c(0), onclick: () => {} } });
    const count = container.querySelector(".lm-count")!;
    expect(count.textContent?.replace(/\s+/g, "")).toBe("0/3");
    expect(count.classList.contains("lm-enabled")).toBe(false);
    expect(count.classList.contains("lm-warning")).toBe(false);
  });

  it("多启用且开启提醒时用警告样式并读出风险", () => {
    const { container } = render(CharacterCard, { props: { character: c(2), onclick: () => {} } });
    const count = container.querySelector(".lm-count")!;
    expect(count.classList.contains("lm-warning")).toBe(true);
    expect(count.getAttribute("title")).toContain("多个 Mod 可能互相影响");
    expect(count.querySelector("svg")).toBeTruthy();
  });

  it("关闭风险提示后多个启用不再警告", () => {
    const { container } = render(CharacterCard, {
      props: { character: c(3), warnMultipleEnabled: false, onclick: () => {} },
    });
    expect(container.querySelector(".lm-count")!.classList.contains("lm-warning")).toBe(false);
  });

  it("收藏与进入详情互不误触", async () => {
    const onclick = vi.fn();
    const ontogglefavorite = vi.fn();
    render(CharacterCard, {
      props: { character: c(1, 3, { is_favorite: false }), onclick, ontogglefavorite },
    });
    await fireEvent.click(screen.getByRole("button", { name: "收藏流萤" }));
    expect(ontogglefavorite).toHaveBeenCalledTimes(1);
    expect(onclick).not.toHaveBeenCalled();
  });

  it("已收藏时 aria-pressed 为真且可取消", () => {
    render(CharacterCard, {
      props: { character: c(1, 3, { is_favorite: true }), onclick: () => {} },
    });
    const btn = screen.getByRole("button", { name: "取消收藏流萤" });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("lm-liked")).toBe(true);
  });

  it("缺图时显示占位且不渲染 img", () => {
    const { container } = render(CharacterCard, { props: { character: c(0, 0), onclick: () => {} } });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".lm-noportrait")).toBeTruthy();
  });

  it("卡片按钮带可访问名称与导航标识", () => {
    const { container } = render(CharacterCard, {
      props: { character: c(1, 3, { element: "Fire" }), onclick: () => {} },
    });
    const body = container.querySelector(".lm-cardbody")!;
    expect(body.getAttribute("data-nav-id")).toBe("char:Firefly");
    expect(body.getAttribute("aria-label")).toContain("流萤");
    expect(body.getAttribute("aria-label")).toContain("火");
  });
});
