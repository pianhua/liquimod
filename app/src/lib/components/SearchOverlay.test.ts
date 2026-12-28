import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import type { CategoryDto, CharacterSummary, ModIndexDto, WeaponSummary } from "$lib/api";
import type { View } from "$lib/view";
import SearchOverlay from "./SearchOverlay.svelte";
import type { SearchAction } from "$lib/search";

const characters: CharacterSummary[] = [
  { internal_name: "Firefly", display_name: "流萤", image: null, total: 2, enabled: 1 },
  { internal_name: "Acheron", display_name: "黄泉", image: null, total: 0, enabled: 0 },
];
const categories: CategoryDto[] = [
  { id: 1, name: "光锥", ord: 1, kind: "lightcone", mod_count: 2 },
  { id: 9, name: "武器", ord: 2, kind: "weapon", mod_count: 1 },
];
const mods: ModIndexDto[] = [
  { id: 10, name: "夏日外观", character: "Firefly", category_id: null, enabled: true, storage_kind: "managed" },
  { id: 11, name: "场景天幕", character: "Firefly", category_id: 9, enabled: false, storage_kind: "external" },
];

let navigated: Array<[View, string | undefined]>;
let actionCalls: number;
let onnavigate: (view: View, filter?: string) => void;
let actions: SearchAction[];

beforeEach(() => {
  navigated = [];
  actionCalls = 0;
  onnavigate = (view, filter) => {
    navigated.push([view, filter]);
  };
  actions = [
    { id: "home", label: "返回角色库", detail: "查看全部角色", meta: "页面", icon: "home", run: () => (actionCalls += 1) },
    { id: "settings", label: "打开设置", detail: "外观与配置", meta: "页面", icon: "settings", run: () => {} },
  ];
});

const weapons: WeaponSummary[] = [
  { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 1, enabled: 0, weapon_type: "Polearm", rarity: 5 },
];

function renderOpen(over: Record<string, unknown> = {}) {
  return render(SearchOverlay, {
    props: { open: true, characters, categories, mods, actions, onnavigate, ...over },
  });
}

function dialog(container: HTMLElement) {
  return container.querySelector("dialog.lm-cmdk") as HTMLDialogElement | null;
}

describe("SearchOverlay", () => {
  it("输入法选词时不跳转，武器结果使用对应图鉴缩略图", async () => {
    const { container } = renderOpen({ weapons, game: "genshin" });
    const input = await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.input(input, { target: { value: "护摩" } });
    expect(screen.getByRole("option").querySelector("img")).toHaveAttribute("src", "/genshin/images/weapons/Staff_of_Homa.png");
    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(navigated).toHaveLength(0);
    expect(dialog(container)).toHaveAttribute("open");
  });

  it("打开时聚焦输入框并显示快捷操作", async () => {
    const { container } = renderOpen();
    await waitFor(() => expect(dialog(container)).toHaveAttribute("open"));
    const input = screen.getByRole("combobox", { name: "全局搜索" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect(screen.getByText("快捷操作")).toBeTruthy();
    expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual([
      expect.stringContaining("返回角色库"),
      expect.stringContaining("打开设置"),
    ]);
  });

  it("输入过滤后可用方向键选择并按 Enter 跳转", async () => {
    const { container } = renderOpen();
    const input = await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.input(input, { target: { value: "流萤" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("流萤");
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    await fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    await fireEvent.keyDown(input, { key: "ArrowUp" });
    await fireEvent.keyDown(input, { key: "Enter" });

    expect(navigated).toEqual([[{ kind: "character", name: "Firefly", display: "流萤" }, undefined]]);
    await waitFor(() => expect(dialog(container)).not.toHaveAttribute("open"));
  });

  it("切换分类范围后点击结果跳转到分类", async () => {
    const { container } = renderOpen();
    await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.click(screen.getByRole("button", { name: "分类" }));
    expect(screen.getByRole("button", { name: "分类" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("option").map((el) => el.textContent)).toEqual([
      expect.stringContaining("光锥"),
      expect.stringContaining("武器"),
    ]);
    await fireEvent.click(screen.getByRole("option", { name: /光锥/ }));
    expect(navigated).toEqual([[{ kind: "type", id: 1, name: "光锥" }, undefined]]);
    await waitFor(() => expect(dialog(container)).not.toHaveAttribute("open"));
  });

  it("存在武器时可切换到武器范围并跳转武器详情", async () => {
    const { container } = renderOpen({ weapons });
    await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.click(screen.getByRole("button", { name: "武器" }));
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("护摩之杖");
    await fireEvent.click(options[0]);
    expect(navigated).toEqual([
      [
        {
          kind: "weapon",
          name: "Staff of Homa",
          display: "护摩之杖",
          categoryId: 9,
          categoryName: "武器",
        },
        undefined,
      ],
    ]);
    await waitFor(() => expect(dialog(container)).not.toHaveAttribute("open"));
  });

  it("选择快捷操作会执行回调并关闭浮层", async () => {
    const { container } = renderOpen();
    await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.click(screen.getByRole("option", { name: /返回角色库/ }));
    expect(actionCalls).toBe(1);
    await waitFor(() => expect(dialog(container)).not.toHaveAttribute("open"));
  });

  it("无匹配显示空态，Esc 关闭浮层", async () => {
    const { container } = renderOpen();
    const input = await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.input(input, { target: { value: "不存在的内容" } });
    expect(screen.getByText(/没有匹配「不存在的内容」的结果/)).toBeTruthy();
    await fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(dialog(container)).not.toHaveAttribute("open"));
  });
});
