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
    onUninstallAll: vi.fn(),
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

  it("卸载需要二次确认，可取消", async () => {
    const onUninstallAll = vi.fn();
    render(BatchActionBar, { props: baseProps({ onUninstallAll }) });

    await fireEvent.click(screen.getByText("卸载"));
    expect(screen.getByText(/确认卸载3项/)).toBeTruthy();
    await fireEvent.click(screen.getByText("取消"));
    expect(onUninstallAll).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByText("卸载"));
    await fireEvent.click(screen.getByText("确定"));
    expect(onUninstallAll).toHaveBeenCalledTimes(1);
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
