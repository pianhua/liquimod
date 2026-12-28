import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import Sidebar from "./Sidebar.svelte";
import type { CategoryDto } from "$lib/api";
import type { View } from "$lib/view";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const cats: CategoryDto[] = [
  { id: 1, name: "光锥", ord: 1, kind: "lightcone", mod_count: 2 },
  { id: 2, name: "立绘", ord: 2, kind: "portrait", mod_count: 0 },
  { id: 3, name: "场景", ord: 3, kind: "scene", mod_count: 0 },
  { id: 4, name: "NPC", ord: 4, kind: "npc", mod_count: 1 },
  { id: 5, name: "其他", ord: 5, kind: "other", mod_count: 0 },
  { id: 9, name: "武器", ord: 6, kind: null, mod_count: 3 },
];

type SidebarProps = {
  view: View;
  categories: CategoryDto[];
  charCatName: string;
  favCount?: number;
  collapsed?: boolean;
  gameRunning?: boolean;
  onnavigate: (v: View) => void;
  onlaunch?: () => void;
  oncategorymenu?: (c: CategoryDto, x: number, y: number) => void;
};

function props(over: Partial<SidebarProps> = {}) {
  return {
    view: { kind: "home" } as const,
    categories: cats,
    charCatName: "角色",
    favCount: 2,
    collapsed: false,
    onnavigate: vi.fn(),
    ...over,
  };
}

describe("Sidebar", () => {
  it.each(["诊断中心", "设置"])("切到%s后只有一个当前页，收起时仍可访问分类和启动选项", (page) => {
    const { container } = render(Sidebar, {
      props: {
        ...props({ view: { kind: "favorites" }, collapsed: true }),
        onnewcategory: vi.fn(),
        showSettings: page === "设置",
        showDiagnostics: page === "诊断中心",
      },
    });
    const active = container.querySelectorAll("[aria-current=page]");
    expect(active).toHaveLength(1);
    expect(active[0]).toHaveAccessibleName(page);
    expect(screen.getByRole("button", { name: "新建分类" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "启动选项" })).toBeEnabled();
  });

  it("渲染角色库、收藏与分类导航", () => {
    render(Sidebar, { props: props() });
    expect(screen.getByText("角色")).toBeTruthy();
    expect(screen.getByText("我的收藏")).toBeTruthy();
    expect(screen.getByText("光锥")).toBeTruthy();
    expect(screen.getByText("立绘")).toBeTruthy();
    expect(screen.getByText("场景")).toBeTruthy();
    expect(screen.getByText("NPC")).toBeTruthy();
    expect(screen.getByText("其他")).toBeTruthy();
    expect(screen.getByText("武器")).toBeTruthy();
    expect(screen.getByText("诊断中心")).toBeTruthy();
    expect(screen.getByText("设置")).toBeTruthy();
  });

  it("收藏项显示收藏数量", () => {
    render(Sidebar, { props: props({ favCount: 7 }) });
    expect(screen.getByText("7")).toBeTruthy();
  });

  it("点击角色导航到 home", async () => {
    const p = props();
    render(Sidebar, { props: p });
    await fireEvent.click(screen.getByText("角色"));
    expect(p.onnavigate).toHaveBeenCalledWith({ kind: "home" });
  });

  it("点击我的收藏导航到 favorites", async () => {
    const p = props();
    render(Sidebar, { props: p });
    await fireEvent.click(screen.getByText("我的收藏"));
    expect(p.onnavigate).toHaveBeenCalledWith({ kind: "favorites" });
  });

  it("点击实体类导航到 type", async () => {
    const p = props();
    render(Sidebar, { props: p });
    await fireEvent.click(screen.getByText("光锥"));
    expect(p.onnavigate).toHaveBeenCalledWith({ kind: "type", id: 1, name: "光锥" });
  });

  it("当前 type 视图高亮", () => {
    render(Sidebar, { props: props({ view: { kind: "type", id: 1, name: "光锥" } }) });
    const btn = screen.getByText("光锥").closest("button")!;
    expect(btn.getAttribute("aria-current")).toBe("page");
  });

  it("从分类进入角色详情时分类保持高亮", () => {
    render(Sidebar, {
      props: props({
        view: { kind: "character", name: "A", display: "A", categoryId: 1, categoryName: "光锥" },
      }),
    });
    expect(screen.getByText("光锥").closest("button")!.getAttribute("aria-current")).toBe("page");
  });

  it("游戏运行中禁用新建分类并给出原因", () => {
    render(Sidebar, { props: props({ gameRunning: true }) });
    const btn = screen.getByRole("button", { name: "新建分类" });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.getAttribute("title")).toContain("游戏运行中");
  });

  it("启动区显示模组启动并在运行中禁用且标记运行态", async () => {
    const onlaunch = vi.fn();
    const { container, rerender } = render(Sidebar, { props: { ...props(), onlaunch } });
    const startBtn = () => container.querySelector(".lm-start") as HTMLButtonElement;
    expect(startBtn().classList.contains("lm-running")).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: /模组启动/ }));
    expect(onlaunch).toHaveBeenCalledTimes(1);
    await rerender({ ...props(), onlaunch, gameRunning: true });
    expect(screen.getByText("游戏运行中")).toBeVisible();
    expect(screen.getByRole("button", { name: "游玩模式 · 启动与模式" })).toBeVisible();
    expect(startBtn().disabled).toBe(true);
    expect(startBtn().classList.contains("lm-running")).toBe(true);
  });

  it("右键自定义分类触发分类管理菜单", async () => {
    const oncategorymenu = vi.fn();
    render(Sidebar, { props: { ...props(), oncategorymenu } });
    await fireEvent.contextMenu(screen.getByText("武器").closest("button")!);
    expect(oncategorymenu).toHaveBeenCalledTimes(1);
    expect(oncategorymenu.mock.calls[0][0].id).toBe(9);
  });

  it("固定分类不提供分类管理菜单", async () => {
    const oncategorymenu = vi.fn();
    render(Sidebar, { props: { ...props(), oncategorymenu } });
    await fireEvent.contextMenu(screen.getByText("光锥").closest("button")!);
    expect(oncategorymenu).not.toHaveBeenCalled();
  });

  it("键盘 ContextMenu 键打开分类管理菜单", async () => {
    const oncategorymenu = vi.fn();
    render(Sidebar, { props: { ...props(), oncategorymenu } });
    await fireEvent.keyDown(screen.getByText("武器").closest("button")!, { key: "ContextMenu" });
    expect(oncategorymenu).toHaveBeenCalledTimes(1);
  });
});
