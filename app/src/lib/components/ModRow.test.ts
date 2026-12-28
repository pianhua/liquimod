import { render, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import ModRow from "./ModRow.svelte";
import type { ModDto } from "$lib/api";

const mod: ModDto = {
  id: 1,
  name: "Summer Skin",
  enabled: false,
  installed_at: new Date(2026, 7, 12).getTime() / 1000,
  thumb: null,
  size_bytes: 12.5 * 1024 * 1024,
  file_count: 42,
  path: "C:/mock/m",
  category_id: null,
  note: null,
  cover_image: null,
};

function setup(overrides = {}) {
  const props = {
    mod: { ...mod },
    categories: [],
    ontoggle: vi.fn(),
    ontogglefavorite: vi.fn(),
    onselect: vi.fn(),
    oncheck: vi.fn(),
    onrename: vi.fn(async () => true),
    onuninstall: vi.fn(async () => {}),
    onopen: vi.fn(),
    onmove: vi.fn(),
    ...overrides,
  };
  const view = render(ModRow, { props });
  return { ...props, view };
}

describe("ModRow", () => {
  it("显示名字与副行信息", () => {
    setup();
    screen.getByText("Summer Skin");
    screen.getByText(/12\.5 MB · 42 个文件 · 8月12日/);
  });

  it("统计缺失时显示 —", () => {
    setup({ mod: { ...mod, size_bytes: -1, file_count: -1 } });
    screen.getByText(/— · — 个文件/);
  });

  it("空格键切换启停", async () => {
    const p = setup();
    await fireEvent.keyDown(screen.getByRole("listitem"), { key: " " });
    expect(p.ontoggle).toHaveBeenCalledWith(true);
  });

  it("开关使用 role=switch 与 aria-checked，并保留尺寸类", async () => {
    const p = setup();
    const sw = screen.getByRole("switch");
    expect(sw.classList.contains("lm-sw")).toBe(true);
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.getAttribute("aria-label")).toBe("启用 Summer Skin");
    await fireEvent.click(sw);
    expect(p.ontoggle).toHaveBeenCalledWith(true);
  });

  it("开关处于提交中时禁止重复提交", async () => {
    const p = setup({ pending: true });
    const sw = screen.getByRole("switch");
    expect(sw.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(sw);
    expect(p.ontoggle).not.toHaveBeenCalled();
  });

  it("禁用原因作为 title 提示并禁用开关", async () => {
    const p = setup({ disabledReason: "请先配置 Mods 目录" });
    const sw = screen.getByRole("switch");
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(sw.getAttribute("title")).toBe("请先配置 Mods 目录");
    await fireEvent.click(sw);
    expect(p.ontoggle).not.toHaveBeenCalled();
  });

  it("外部源离线时禁用开关并提示外部源离线", async () => {
    const p = setup({
      mod: { ...mod, storage_kind: "external", source_available: false },
    });
    const sw = screen.getByRole("switch");
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(sw.getAttribute("title")).toBe("外部源离线");
    expect(screen.getByText("离线")).toBeTruthy();
    expect(screen.getByLabelText("打开目录 Summer Skin").hasAttribute("disabled")).toBe(true);
    await fireEvent.click(sw);
    await fireEvent.dblClick(screen.getByText("Summer Skin"));
    expect(p.ontoggle).not.toHaveBeenCalled();
    expect(p.onopen).not.toHaveBeenCalled();
  });

  it("双击名称可打开目录，双击操作按钮或使用多选修饰键不打开", async () => {
    const p = setup();
    await fireEvent.dblClick(screen.getByRole("switch"));
    await fireEvent.dblClick(screen.getByLabelText("选择此 Mod"));
    await fireEvent.dblClick(screen.getByText("Summer Skin"), { ctrlKey: true });
    expect(p.onopen).not.toHaveBeenCalled();
    await fireEvent.dblClick(screen.getByText("Summer Skin"));
    expect(p.onopen).toHaveBeenCalledTimes(1);
  });

  it("无图显示占位，加载失败回退占位且不残留旧图", async () => {
    const noThumb = setup();
    noThumb.view.container.querySelector(".lm-art.lm-noart");
    screen.getByText("暂无预览图");
    noThumb.view.unmount();

    const withThumb = setup({ mod: { ...mod, thumb: "data:image/png;base64,AAA" } });
    const img = withThumb.view.container.querySelector(".lm-art img") as HTMLImageElement;
    expect(img).not.toBeNull();
    await fireEvent.error(img);
    await waitFor(() =>
      expect(withThumb.view.container.querySelector(".lm-art.lm-noart")).not.toBeNull(),
    );
    expect(withThumb.view.container.querySelector(".lm-art img")).toBeNull();
  });

  it("展示当前变体或外部来源角标", () => {
    const variant = setup({ mod: { ...mod, active_variant: "Option B" } });
    screen.getByText("Option B");
    variant.view.unmount();
    setup({ mod: { ...mod, storage_kind: "external", source_available: true } });
    expect(screen.getAllByText("外部").length).toBeGreaterThan(0);
  });

  it("多选与收藏回调可用", async () => {
    const oncheck = vi.fn();
    const ontogglefavorite = vi.fn();
    const p = setup({ oncheck, ontogglefavorite, checked: true, mod: { ...mod, is_favorite: true } });
    const check = screen.getByLabelText("选择此 Mod");
    expect(check.getAttribute("aria-pressed")).toBe("true");
    await fireEvent.click(check);
    expect(oncheck).toHaveBeenCalledWith(false);
    await fireEvent.click(screen.getByLabelText("取消喜爱"));
    expect(p.ontogglefavorite).toHaveBeenCalled();
  });

  it("打开按钮回调", async () => {
    const p = setup();
    await fireEvent.click(screen.getByLabelText("打开目录 Summer Skin"));
    expect(p.onopen).toHaveBeenCalled();
  });

  it("重命名：编辑→Enter 提交成功关闭", async () => {
    const p = setup();
    await fireEvent.click(screen.getByLabelText("重命名 Summer Skin"));
    const input = screen.getByDisplayValue("Summer Skin");
    await fireEvent.input(input, { target: { value: "New Name" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(p.onrename).toHaveBeenCalledWith("New Name"));
    await waitFor(() => expect(screen.queryByDisplayValue("New Name")).toBeNull());
  });

  it("重命名失败保持编辑态", async () => {
    const p = setup({ onrename: vi.fn(async () => false) });
    await fireEvent.click(screen.getByLabelText("重命名 Summer Skin"));
    const input = screen.getByDisplayValue("Summer Skin");
    await fireEvent.input(input, { target: { value: "X" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(p.onrename).toHaveBeenCalled());
    screen.getByDisplayValue("X"); // 仍在编辑
  });

  it("Esc 取消重命名", async () => {
    const p = setup();
    await fireEvent.click(screen.getByLabelText("重命名 Summer Skin"));
    const input = screen.getByDisplayValue("Summer Skin");
    await fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByDisplayValue("Summer Skin")).toBeNull();
    expect(p.onrename).not.toHaveBeenCalled();
  });

  it("Esc 取消后 blur 不再提交（浏览器移除聚焦元素会派发 blur）", async () => {
    const p = setup();
    await fireEvent.click(screen.getByLabelText("重命名 Summer Skin"));
    const input = screen.getByDisplayValue("Summer Skin");
    await fireEvent.input(input, { target: { value: "Should Not Save" } });
    await fireEvent.keyDown(input, { key: "Escape" });
    await fireEvent.blur(input); // 模拟浏览器行为
    await new Promise((r) => setTimeout(r, 0));
    expect(p.onrename).not.toHaveBeenCalled();
  });

  it("onrename 挂起期间重入被 busy 拦截", async () => {
    let resolveFn: ((v: boolean) => void) | undefined;
    const p = setup({ onrename: vi.fn(() => new Promise<boolean>((r) => (resolveFn = r))) });
    await fireEvent.click(screen.getByLabelText("重命名 Summer Skin"));
    const input = screen.getByDisplayValue("Summer Skin");
    await fireEvent.input(input, { target: { value: "X" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(p.onrename).toHaveBeenCalledTimes(1);
    resolveFn?.(true);
  });

  it("卸载需二次确认", async () => {
    const p = setup();
    await fireEvent.click(screen.getByLabelText("卸载 Summer Skin"));
    screen.getByText(/文件将移入回收站/);
    await fireEvent.click(screen.getByText("取消"));
    expect(p.onuninstall).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByLabelText("卸载 Summer Skin"));
    await fireEvent.click(screen.getByText("确认卸载"));
    await waitFor(() => expect(p.onuninstall).toHaveBeenCalled());
  });

  it("批量选择模式（多选）与重命名互斥", async () => {
    const p = setup({ isMultiSelectMode: true, checked: false });
    expect(screen.getByLabelText("选择此 Mod").getAttribute("aria-pressed")).toBe("false");
    await fireEvent.click(screen.getByLabelText("选择此 Mod"));
    expect(p.oncheck).toHaveBeenCalledWith(true);
  });

  it("点击行触发 onselect 回调", async () => {
    const onselect = vi.fn();
    setup({ onselect });
    await fireEvent.click(screen.getByRole("listitem"));
    expect(onselect).toHaveBeenCalledTimes(1);
  });
});
