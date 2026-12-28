import { render, fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import BatchActionBar from "./BatchActionBar.svelte";
import type { CategoryDto } from "$lib/api";

const categories: CategoryDto[] = [
  { id: 1, name: "立绘替换", ord: 1, kind: null, mod_count: 5 },
  { id: 2, name: "特效增强", ord: 2, kind: null, mod_count: 3 },
];

function baseProps(over = {}) {
  return {
    selectedCount: 3,
    categories,
    onEnableAll: vi.fn(),
    onDisableAll: vi.fn(),
    onMoveCategory: vi.fn(),
    onReassignCharacter: vi.fn(),
    onRequestUninstall: vi.fn(),
    onClearSelection: vi.fn(),
    ...over,
  };
}

describe("BatchActionBar", () => {
  it("当选中数量为 0 时不显示", () => {
    const { container } = render(BatchActionBar, {
      props: baseProps({ selectedCount: 0 }),
    });

    expect(container.querySelector('[role="toolbar"]')).toBeNull();
  });

  it("当选中数量 > 0 时显示并正确响应操作", async () => {
    const onEnableAll = vi.fn();
    const onDisableAll = vi.fn();
    const onClearSelection = vi.fn();

    render(BatchActionBar, {
      props: baseProps({ onEnableAll, onDisableAll, onClearSelection }),
    });

    screen.getByText("已选中 3 项");

    const enableBtn = screen.getByText("启用");
    await fireEvent.click(enableBtn);
    expect(onEnableAll).toHaveBeenCalled();

    const disableBtn = screen.getByText("禁用");
    await fireEvent.click(disableBtn);
    expect(onDisableAll).toHaveBeenCalled();

    const clearBtn = screen.getByTitle(/取消选择/);
    await fireEvent.click(clearBtn);
    expect(onClearSelection).toHaveBeenCalled();
  });

  it("分类菜单可选择角色默认分类或自定义分类", async () => {
    const onMoveCategory = vi.fn();
    render(BatchActionBar, { props: baseProps({ onMoveCategory }) });

    await fireEvent.click(screen.getByTitle("批量移动到分类"));
    expect(screen.getByRole("menu", { name: "批量移动到分类" })).toBeTruthy();
    await fireEvent.click(screen.getByText("立绘替换"));
    expect(onMoveCategory).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("menu", { name: "批量移动到分类" })).toBeNull();
  });

  it("只向父级请求确认，由父级区分外部连接与托管文件", async () => {
    const onRequestUninstall = vi.fn();
    render(BatchActionBar, { props: baseProps({ onRequestUninstall, uninstallLabel: "断开" }) });
    await fireEvent.click(screen.getByRole("button", { name: "断开" }));
    expect(onRequestUninstall).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "确定" })).toBeNull();
  });

  it("方向键和 Home / End 只在可用操作之间移动", async () => {
    render(BatchActionBar, { props: baseProps({ enableReason: "外部源离线", destructiveLocked: true }) });
    const disable = screen.getByRole("button", { name: "禁用" });
    const category = screen.getByRole("button", { name: "分类" });
    const clear = screen.getByTitle(/取消选择/);
    disable.focus();
    await fireEvent.keyDown(disable, { key: "ArrowRight" });
    expect(document.activeElement).toBe(category);
    await fireEvent.keyDown(category, { key: "ArrowRight" });
    expect(document.activeElement).toBe(clear);
    await fireEvent.keyDown(clear, { key: "Home" });
    expect(document.activeElement).toBe(disable);
    await fireEvent.keyDown(disable, { key: "End" });
    expect(document.activeElement).toBe(clear);
  });

  it("游戏运行期间禁用换角色与卸载并提示原因", () => {
    render(BatchActionBar, { props: baseProps({ destructiveLocked: true }) });
    const reassign = screen.getByRole("button", { name: /换角色/ });
    const remove = screen.getByRole("button", { name: /卸载/ });
    expect(reassign.hasAttribute("disabled")).toBe(true);
    expect(reassign.getAttribute("title")).toContain("游戏运行期间");
    expect(remove.hasAttribute("disabled")).toBe(true);
    expect(remove.getAttribute("title")).toContain("游戏运行期间");
  });
});
