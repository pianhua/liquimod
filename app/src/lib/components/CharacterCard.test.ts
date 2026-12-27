import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import CharacterCard from "./CharacterCard.svelte";
import type { CharacterSummary } from "$lib/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function c(enabled: number, total = 3, over: Partial<CharacterSummary> = {}): CharacterSummary {
  return { internal_name: "Firefly", display_name: "流萤", image: null, total, enabled, ...over };
}

describe("CharacterCard", () => {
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
