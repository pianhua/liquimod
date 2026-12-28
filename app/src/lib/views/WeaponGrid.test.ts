import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import WeaponGrid from "./WeaponGrid.svelte";
import type { WeaponSummary } from "$lib/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const weapons: WeaponSummary[] = [
  { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 2, enabled: 1, weapon_type: "Polearm", rarity: 5 },
  { internal_name: "The Catch", display_name: "「渔获」", image: "The_Catch.png", total: 1, enabled: 1, weapon_type: "Polearm", rarity: 4 },
  { internal_name: "Verdict", display_name: "裁断", image: "Verdict.webp", total: 0, enabled: 0, weapon_type: "Claymore", rarity: 5 },
];

function props(over: Record<string, unknown> = {}) {
  return {
    weapons,
    query: "",
    onselect: vi.fn(),
    ...over,
  };
}

describe("WeaponGrid", () => {
  it("渲染武器卡片、类型与星级徽标及标题统计", () => {
    const { container } = render(WeaponGrid, { props: props() });
    expect(screen.getByText("护摩之杖")).toBeTruthy();
    expect(screen.getByText("裁断")).toBeTruthy();
    expect(screen.getByText("长柄武器 · 5★")).toBeTruthy();
    expect(container.querySelectorAll(".lm-character")).toHaveLength(3);
    const meta = container.querySelector(".lm-meta")!;
    expect(meta.textContent?.replace(/\s+/g, " ")).toContain("3 件");
    expect(meta.textContent?.replace(/\s+/g, " ")).toContain("3 个 Mod");
  });

  it("按武器类型筛选", async () => {
    const { container } = render(WeaponGrid, { props: props() });
    await fireEvent.click(screen.getByRole("button", { name: "长柄武器" }));
    expect(container.querySelectorAll(".lm-character")).toHaveLength(2);
    expect(screen.queryByText("裁断")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "双手剑" }));
    expect(container.querySelectorAll(".lm-character")).toHaveLength(1);
    expect(screen.getByText("裁断")).toBeTruthy();
  });

  it("按搜索词过滤武器", () => {
    render(WeaponGrid, { props: props({ query: "渔获" }) });
    expect(screen.getByText("「渔获」")).toBeTruthy();
    expect(screen.queryByText("护摩之杖")).toBeNull();
  });

  it("无匹配时清除筛选按钮重置类型与有 Mod 过滤", async () => {
    const empty: WeaponSummary[] = [];
    const { container } = render(WeaponGrid, { props: props({ weapons: empty, query: "zzz" }) });
    await fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(screen.getByRole("button", { name: "全部" }).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll(".lm-character")).toHaveLength(0);
  });

  it("无匹配时显示武器空态", () => {
    render(WeaponGrid, { props: props({ query: "zzz" }) });
    expect(screen.getByText("没有匹配的武器")).toBeTruthy();
  });

  it("仅看有 Mod 过滤掉零 Mod 武器", async () => {
    const { container } = render(WeaponGrid, { props: props() });
    await fireEvent.click(screen.getByRole("button", { name: "仅看有 Mod" }));
    expect(container.querySelectorAll(".lm-character")).toHaveLength(2);
    expect(screen.queryByText("裁断")).toBeNull();
  });

  it("点击武器卡触发 onselect", async () => {
    const onselect = vi.fn();
    render(WeaponGrid, { props: props({ onselect }) });
    await fireEvent.click(screen.getByText("护摩之杖"));
    expect(onselect).toHaveBeenCalledWith(weapons[0]);
  });

  it("未归属武器卡片使用占位且不渲染图片", () => {
    const withOthers: WeaponSummary[] = [
      ...weapons,
      { internal_name: "others", display_name: "未归属武器 / 通用", image: null, total: 1, enabled: 0, weapon_type: null, rarity: null },
    ];
    const { container } = render(WeaponGrid, { props: props({ weapons: withOthers }) });
    const othersCard = screen.getByText("未归属武器 / 通用").closest(".lm-character")!;
    expect(othersCard.querySelector("img")).toBeNull();
    expect(othersCard.querySelector(".lm-noportrait")).toBeTruthy();
    expect(container.querySelectorAll(".lm-character")).toHaveLength(4);
  });

  it("导入按钮把点击事件交给 onimport 作为菜单锚点", async () => {
    const onimport = vi.fn();
    render(WeaponGrid, { props: props({ onimport }) });
    await fireEvent.click(screen.getByRole("button", { name: /导入 Mod/ }));
    expect(onimport).toHaveBeenCalledTimes(1);
  });

  it("排序菜单可切换排序方式", async () => {
    render(WeaponGrid, { props: props() });
    await fireEvent.click(screen.getByRole("button", { name: "排序 · 默认排序" }));
    await fireEvent.click(screen.getByRole("menuitemradio", { name: "星级稀有度" }));
    expect(screen.getByRole("button", { name: "排序 · 星级稀有度" }).textContent).toContain("星级稀有度");
  });
});
