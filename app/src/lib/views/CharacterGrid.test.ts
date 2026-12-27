import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import CharacterGrid from "./CharacterGrid.svelte";
import type { CharacterSummary } from "$lib/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const characters: CharacterSummary[] = [
  { internal_name: "Acheron", display_name: "Acheron", image: "acheron.png", total: 3, enabled: 2 },
  { internal_name: "Others", display_name: "其他", image: null, total: 1, enabled: 0 },
  { internal_name: "Empty", display_name: "空角色", image: null, total: 0, enabled: 0 },
];

describe("CharacterGrid", () => {
  it("渲染角色卡与标题统计", () => {
    const { container } = render(CharacterGrid, {
      props: { characters, query: "", onselect: () => {} },
    });
    expect(screen.getByText("Acheron")).toBeTruthy();
    expect(screen.getByText("其他")).toBeTruthy();
    const meta = container.querySelector(".lm-meta")!;
    expect(meta.textContent?.replace(/\s+/g, " ")).toContain("3 位");
    expect(meta.textContent?.replace(/\s+/g, " ")).toContain("4 个 Mod");
    expect(container.querySelectorAll(".lm-character")).toHaveLength(3);
  });

  it("搜索过滤后显示空态", () => {
    render(CharacterGrid, { props: { characters, query: "zzz", onselect: () => {} } });
    expect(screen.getByText("没有匹配的角色")).toBeTruthy();
  });

  it("点击卡片触发 onselect", async () => {
    const onselect = vi.fn();
    render(CharacterGrid, { props: { characters, query: "", onselect } });
    await fireEvent.click(screen.getByText("Acheron"));
    expect(onselect).toHaveBeenCalledWith(characters[0]);
  });

  it("仅看有 Mod 过滤掉零 Mod 角色", async () => {
    const { container } = render(CharacterGrid, {
      props: { characters, query: "", onselect: () => {} },
    });
    await fireEvent.click(screen.getByRole("button", { name: "仅看有 Mod" }));
    expect(container.querySelectorAll(".lm-character")).toHaveLength(2);
    expect(screen.queryByText("空角色")).toBeNull();
  });

  it("元素筛选与搜索同时生效", async () => {
    const withElement: CharacterSummary[] = [
      { ...characters[0], element: "Fire" },
      { ...characters[1], element: "Ice" },
    ];
    const { container } = render(CharacterGrid, {
      props: { characters: withElement, query: "", onselect: () => {} },
    });
    await fireEvent.click(screen.getByRole("button", { name: "火" }));
    expect(container.querySelectorAll(".lm-character")).toHaveLength(1);
    expect(screen.getByText("Acheron")).toBeTruthy();
  });

  it("原神游戏使用原神元素筛选并过滤角色", async () => {
    const genshinChars: CharacterSummary[] = [
      { internal_name: "Furina", display_name: "芙宁娜", image: null, total: 1, enabled: 0, element: "Hydro" },
      { internal_name: "Albedo", display_name: "阿贝多", image: null, total: 0, enabled: 0, element: "Geo" },
    ];
    const { container } = render(CharacterGrid, {
      props: { characters: genshinChars, query: "", game: "genshin", onselect: () => {} },
    });
    expect(screen.getByRole("button", { name: "岩" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "量子" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "水" }));
    expect(container.querySelectorAll(".lm-character")).toHaveLength(1);
    expect(screen.getByText("芙宁娜")).toBeTruthy();
  });

  it("收藏页零收藏时显示小涟空态", () => {
    render(CharacterGrid, {
      props: { characters, query: "", favoritesOnly: true, onselect: () => {} },
    });
    expect(screen.getByText("还没有收藏")).toBeTruthy();
  });

  it("收藏页只显示已收藏角色", () => {
    const favs: CharacterSummary[] = [{ ...characters[0], is_favorite: true }, characters[1]];
    const { container } = render(CharacterGrid, {
      props: { characters: favs, query: "", favoritesOnly: true, onselect: () => {} },
    });
    expect(container.querySelectorAll(".lm-character")).toHaveLength(1);
    expect(screen.getByText("我的收藏")).toBeTruthy();
  });

  it("导入按钮把点击事件交给 onimport 作为菜单锚点", async () => {
    const onimport = vi.fn();
    render(CharacterGrid, { props: { characters, query: "", onselect: () => {}, onimport } });
    const button = screen.getByRole("button", { name: /导入 Mod/ });
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    await fireEvent.click(button);
    expect(onimport).toHaveBeenCalledTimes(1);
    expect(onimport.mock.calls[0][0]?.type).toBe("click");
  });
});
