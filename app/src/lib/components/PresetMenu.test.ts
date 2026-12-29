import { render, screen, fireEvent, waitFor, within } from "@testing-library/svelte";
import { describe, it, expect, vi, beforeEach } from "vitest";
import PresetMenu from "./PresetMenu.svelte";
import PresetPreview from "./PresetPreview.svelte";
import { api, type PresetDto, type PresetPreviewDto } from "$lib/api";

vi.mock("$lib/api", async (importOriginal) => {
  const orig = await importOriginal<typeof import("$lib/api")>();
  return {
    ...orig,
    api: {
      ...orig.api,
      listPresets: vi.fn(),
      previewPreset: vi.fn(),
      savePreset: vi.fn(),
      applyPreset: vi.fn(),
      deletePreset: vi.fn(),
    },
  };
});

const presets: PresetDto[] = [
  { id: 1, name: "日常出战", created_at: 1 },
  { id: 2, name: "截图模式", created_at: 2 },
];

const comparison: PresetPreviewDto = {
  enable: [{ name: "夏日外观", character: "黄泉", category: null }],
  disable: [{ name: "冬日外观", character: "黄泉", category: null }],
  unchanged: [{ name: "常用特效", character: "流萤", category: "光锥" }],
  missing: 2,
};

describe("PresetMenu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listPresets).mockResolvedValue(presets);
    vi.mocked(api.previewPreset).mockResolvedValue(comparison);
    vi.mocked(api.savePreset).mockResolvedValue({ id: 3, name: "新", created_at: 3 });
    vi.mocked(api.applyPreset).mockResolvedValue({ enabled: 2, disabled: 1 });
    vi.mocked(api.deletePreset).mockResolvedValue(undefined);
  });

  it("打开时加载并列出预设", async () => {
    render(PresetMenu, { props: { onapplied: () => {} } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await waitFor(() => expect(screen.getByText("日常出战")).toBeTruthy());
    expect(screen.getByText("截图模式")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("在长列表里按名称查找，不改保存草稿或覆盖判断，按下箭头到预览", async () => {
    const list = [...presets, ...["FX 01", "FX 02", "FX 03", "FX 04"].map((name, i) => ({
      id: i + 3, name, created_at: i + 3,
    }))];
    vi.mocked(api.listPresets).mockResolvedValue(list);
    render(PresetMenu, { props: { onapplied: vi.fn(), applyDisabled: true } });
    const trigger = screen.getByRole("button", { name: "预设" });
    await fireEvent.click(trigger);
    const search = await screen.findByRole("searchbox", { name: "按名称搜索预设" });
    const draft = screen.getByRole("textbox", { name: "预设名称" });
    await fireEvent.input(draft, { target: { value: "日常出战" } });
    await fireEvent.input(search, { target: { value: " fx 03 " } });
    expect(screen.queryByText("日常出战")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^预览预设/ })).toHaveLength(1);
    expect(draft).toHaveValue("日常出战");
    expect(screen.getByRole("button", { name: "覆盖" })).toBeEnabled();
    search.focus();
    await fireEvent.keyDown(search, { key: "Enter" });
    await fireEvent.keyDown(search, { key: "ArrowDown", isComposing: true });
    expect(search).toHaveFocus();
    await fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "预览预设 FX 03" })).toHaveFocus();
    expect(api.listPresets).toHaveBeenCalledTimes(1);
    expect(api.savePreset).not.toHaveBeenCalled();
    expect(api.applyPreset).not.toHaveBeenCalled();
    expect(api.previewPreset).not.toHaveBeenCalled();
    expect(api.deletePreset).not.toHaveBeenCalled();
    await fireEvent.input(search, { target: { value: "未知" } });
    expect(screen.getByText("没有匹配的预设")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "清除预设名称搜索" }));
    expect(search).toHaveFocus();
    expect(screen.getByText("日常出战")).toBeVisible();
    await fireEvent.input(search, { target: { value: "fx" } });
    await fireEvent.keyDown(search, { key: "Escape" });
    expect(search).toHaveValue("");
    await fireEvent.keyDown(search, { key: "Escape" });
    expect(trigger).toHaveFocus();
  });

  it("保存当前为预设", async () => {
    render(PresetMenu, { props: { onapplied: () => {} } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await fireEvent.input(screen.getByPlaceholderText("保存当前启用为预设…"), {
      target: { value: "新组合" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(api.savePreset).toHaveBeenCalledWith("新组合");
  });

  it("同名覆盖在输入时可见，不会因输入本身触发写入", async () => {
    render(PresetMenu, { props: { onapplied: vi.fn() } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await screen.findByText("日常出战");
    await fireEvent.input(screen.getByRole("textbox", { name: "预设名称" }), {
      target: { value: " 日常出战 " },
    });
    expect(screen.getByRole("status")).toHaveTextContent("保存会覆盖同名预设");
    expect(screen.getByRole("button", { name: "覆盖" })).toBeEnabled();
    expect(api.savePreset).not.toHaveBeenCalled();
  });

  it("游戏运行中只读预览跨角色清单，筛选、关闭不触发应用或刷新", async () => {
    const onapplied = vi.fn();
    render(PresetMenu, { props: { onapplied, applyDisabled: true } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    const button = await screen.findByRole("button", { name: "预览预设 日常出战" });
    button.focus();
    await fireEvent.click(button);
    const dialog = within(await screen.findByRole("dialog", { name: "预览预设 日常出战" }));
    expect(api.previewPreset).toHaveBeenCalledWith(1, "日常出战");
    expect(await dialog.findByText(/2 个 Mod 已不在仓库/)).toBeInTheDocument();
    expect(dialog.getAllByRole("listitem")).toHaveLength(3);
    await fireEvent.click(dialog.getByRole("button", { name: "保持启用 1" }));
    expect(dialog.getByRole("listitem")).toHaveTextContent("流萤 · 光锥");
    await fireEvent.click(dialog.getByRole("button", { name: "返回预设" }));
    await waitFor(() => expect(button).toHaveFocus());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.applyPreset).not.toHaveBeenCalled();
    expect(api.savePreset).not.toHaveBeenCalled();
    expect(api.deletePreset).not.toHaveBeenCalled();
    expect(onapplied).not.toHaveBeenCalled();
  });

  it("WebView 延迟发出原生 close 事件时，紧接的 Esc 也能退出菜单", async () => {
    render(PresetMenu, { props: { onapplied: vi.fn() } });
    const trigger = screen.getByRole("button", { name: "预设" });
    await fireEvent.click(trigger);
    const preview = await screen.findByRole("button", { name: "预览预设 日常出战" });
    preview.focus();
    await fireEvent.click(preview);
    const dialog = await screen.findByRole("dialog", { name: "预览预设 日常出战" });
    vi.spyOn(dialog as HTMLDialogElement, "close").mockImplementation(() => dialog.removeAttribute("open"));
    await fireEvent.click(screen.getByRole("button", { name: "关闭预览" }));
    expect(preview).toHaveFocus();
    await fireEvent.keyDown(preview, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(screen.queryByText("日常出战")).toBeNull();
  });

  it("失效清单和全空预设明确指出会停用全部启用项，读取失败允许重试", async () => {
    vi.mocked(api.previewPreset)
      .mockRejectedValueOnce(new Error("读取超时"))
      .mockResolvedValueOnce({ ...comparison, enable: [], unchanged: [] });
    render(PresetPreview, { props: { preset: presets[0], onclose: vi.fn() } });
    expect(await screen.findByRole("alert")).toHaveTextContent("读取超时");
    await fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    expect(await screen.findByText(/应用将停用当前全部 1 个启用项/)).toBeInTheDocument();
    expect(screen.getByText(/2 个 Mod 已不在仓库/)).toBeInTheDocument();
    expect(api.applyPreset).not.toHaveBeenCalled();
  });

  it("长清单能按分类和名称查找，切换分组保持搜索词", async () => {
    vi.mocked(api.previewPreset).mockResolvedValueOnce({
      ...comparison,
      enable: Array.from({ length: 9 }, (_, i) => ({
        name: `Skin FX ${i}`, character: "黄泉", category: null,
      })),
    });
    render(PresetPreview, { props: { preset: presets[0], onclose: vi.fn() } });
    const search = await screen.findByRole("searchbox", { name: "搜索预设内容" });
    await fireEvent.input(search, { target: { value: "fx 8" } });
    expect(screen.getByRole("listitem")).toHaveTextContent("Skin FX 8");
    await fireEvent.input(search, { target: { value: "光锥" } });
    expect(screen.getByRole("listitem")).toHaveTextContent("常用特效");
    await fireEvent.click(screen.getByRole("button", { name: "将停用 1" }));
    expect(screen.getByText("没有匹配的 Mod")).toBeInTheDocument();
    await fireEvent.click(screen.getByRole("button", { name: "清除预设搜索" }));
    expect(screen.getByRole("listitem")).toHaveTextContent("冬日外观");
  });

  it("仓库版本改变后忽略先前的慢响应，不显示失效条目", async () => {
    let complete!: (value: PresetPreviewDto) => void;
    vi.mocked(api.previewPreset)
      .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }))
      .mockResolvedValueOnce({ enable: [], disable: [], unchanged: [], missing: 0 });
    const props = { preset: presets[0], onclose: vi.fn(), revision: 1 };
    const { rerender } = render(PresetPreview, { props });
    await screen.findByText(/正在比较整个仓库/);
    await rerender({ ...props, revision: 2 });
    await screen.findByText(/无需调整/);
    complete(comparison);
    await Promise.resolve();
    expect(screen.queryByText("夏日外观")).toBeNull();
    expect(api.previewPreset).toHaveBeenCalledTimes(2);
  });

  it("菜单读取失败显示重试，重新打开时不接受上一次打开的迟到数据", async () => {
    let late!: (list: PresetDto[]) => void;
    vi.mocked(api.listPresets)
      .mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
      .mockRejectedValueOnce(new Error("读库失败"));
    render(PresetMenu, { props: { onapplied: vi.fn() } });
    const trigger = screen.getByRole("button", { name: "预设" });
    await fireEvent.click(trigger);
    expect(screen.getByRole("status")).toHaveTextContent("正在读取预设");
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.click(trigger);
    expect(await screen.findByRole("alert")).toHaveTextContent("读库失败");
    await fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    await screen.findByText("截图模式");
    late([]);
    await Promise.resolve();
    expect(screen.getByText("截图模式")).toBeInTheDocument();
  });

  it("应用预设并回调 onapplied", async () => {
    const onapplied = vi.fn();
    render(PresetMenu, { props: { onapplied } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await waitFor(() => screen.getByText("日常出战"));
    await fireEvent.click(screen.getByText("日常出战"));
    expect(api.applyPreset).toHaveBeenCalledWith(1, "日常出战");
    await waitFor(() => expect(onapplied).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("日常出战")).toBeNull());
  });

  it("游戏运行期间禁用应用但仍可查看预设", async () => {
    render(PresetMenu, { props: { onapplied: () => {}, applyDisabled: true } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    const preset = await screen.findByText("日常出战");
    expect(preset.closest("button")?.disabled).toBe(true);
    await fireEvent.click(preset);
    expect(api.applyPreset).not.toHaveBeenCalled();
  });

  it("应用失败也回调 onapplied（部分应用后刷新列表）", async () => {
    vi.mocked(api.applyPreset).mockRejectedValueOnce(new Error("部分 Mod 应用失败"));
    const onapplied = vi.fn();
    render(PresetMenu, { props: { onapplied } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await waitFor(() => screen.getByText("日常出战"));
    await fireEvent.click(screen.getByText("日常出战"));
    await waitFor(() => expect(onapplied).toHaveBeenCalled());
  });

  it("删除预设需确认，取消不调用 API", async () => {
    render(PresetMenu, { props: { onapplied: () => {} } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await waitFor(() => screen.getByText("日常出战"));
    await fireEvent.click(screen.getByLabelText("删除预设 日常出战"));
    expect(api.deletePreset).not.toHaveBeenCalled();
    expect(screen.getByText("确定删除预设「日常出战」吗？")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(api.deletePreset).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByLabelText("删除预设 日常出战"));
    await fireEvent.click(screen.getByRole("button", { name: "删除预设" }));
    await waitFor(() => expect(api.deletePreset).toHaveBeenCalledWith(1));
  });

  it("按 Escape 关闭弹层", async () => {
    render(PresetMenu, { props: { onapplied: () => {} } });
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    await waitFor(() => screen.getByText("日常出战"));
    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("日常出战")).toBeNull());
  });
});
