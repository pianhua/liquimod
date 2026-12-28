import { render, fireEvent, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import ModDetailPane from "./ModDetailPane.svelte";
import { api, type ModDto, type ModImageDto } from "$lib/api";

vi.mock("$lib/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("$lib/api")>();
  return {
    ...original,
    openModFolder: vi.fn(),
  };
});

const mockMod: ModDto = {
  id: 101,
  name: "Firefly Summer Skin",
  enabled: true,
  installed_at: 1700000000,
  thumb: "data:image/jpeg;base64,mockthumb",
  size_bytes: 15 * 1024 * 1024,
  file_count: 8,
  path: "E:/all in/SRMI/Mods/Firefly_Summer",
  category_id: null,
  note: null,
  cover_image: null,
};

function setup(propsOverrides = {}) {
  const props = {
    mod: mockMod,
    categories: [{ id: 1, name: "角色", ord: 0, kind: null, mod_count: 1 }],
    ontoggle: vi.fn(),
    onrename: vi.fn(async () => true),
    onuninstall: vi.fn(async () => {}),
    onopen: vi.fn(),
    onmove: vi.fn(),
    ...propsOverrides,
  };
  const view = render(ModDetailPane, { props });
  return { ...props, view };
}

function picture(name: string, is_cover = false): ModImageDto {
  return { relative_path: "shots/" + name, filename: name, size_bytes: 2048, data_url: name, is_cover };
}

describe("ModDetailPane", () => {
  it("选为封面后图集重新排序，预览仍显示所选文件并能恢复默认", async () => {
    const images = vi.spyOn(api, "getModImages")
      .mockResolvedValueOnce([picture("a.png", true), picture("b.png")])
      .mockResolvedValueOnce([picture("b.png", true), picture("a.png")])
      .mockResolvedValueOnce([picture("a.png", true), picture("b.png")]);
    const setCover = vi.spyOn(api, "setModCoverFromInternal").mockResolvedValue("new-thumb");
    const reset = vi.spyOn(api, "resetModCover").mockResolvedValue(null);
    const onmodchange = vi.fn();
    try {
      const { view } = setup({ onmodchange });
      await fireEvent.click(await screen.findByRole("button", { name: "预览 b.png" }));
      const preview = within(screen.getByRole("dialog", { name: "图片预览" }));
      expect(preview.getByText("2 / 2")).toBeVisible();
      await fireEvent.click(preview.getByRole("button", { name: "设为封面" }));
      expect(setCover).toHaveBeenCalledWith(mockMod.id, "shots/b.png");
      expect(onmodchange).toHaveBeenCalledWith(mockMod.id, { thumb: "new-thumb", cover_image: "shots/b.png" });
      await view.rerender({ mod: { ...mockMod, cover_image: "shots/b.png" } });
      expect(await preview.findByText("1 / 2")).toBeVisible();
      expect(preview.getByRole("img", { name: "b.png" })).toBeVisible();
      await fireEvent.click(preview.getByRole("button", { name: "恢复默认" }));
      expect(reset).toHaveBeenCalledWith(mockMod.id);
      expect(onmodchange).toHaveBeenLastCalledWith(mockMod.id, { thumb: null, cover_image: null });
      expect(await preview.findByText("2 / 2")).toBeVisible();
      expect(preview.getByRole("img", { name: "b.png" })).toBeVisible();
    } finally {
      images.mockRestore();
      setCover.mockRestore();
      reset.mockRestore();
    }
  });

  it("图集错误可重试，外部 Mod 坏图可跳过且预览内无写操作", async () => {
    const images = vi.spyOn(api, "getModImages")
      .mockRejectedValueOnce(new Error("暂时不可用"))
      .mockResolvedValueOnce([picture("missing.png"), picture("ok.png")]);
    try {
      setup({ mod: { ...mockMod, storage_kind: "external", source_available: true } });
      await fireEvent.click(await screen.findByRole("button", { name: "重试加载图集" }));
      await fireEvent.click(await screen.findByRole("button", { name: "预览 missing.png" }));
      const preview = within(screen.getByRole("dialog", { name: "图片预览" }));
      await fireEvent.error(preview.getByRole("img", { name: "missing.png" }));
      expect(preview.getByText("无法显示这张图片")).toBeVisible();
      expect(preview.getByRole("button", { name: "放大" })).toBeDisabled();
      await fireEvent.click(preview.getByRole("button", { name: "下一张" }));
      expect(preview.getByRole("img", { name: "ok.png" })).toBeVisible();
      expect(preview.queryByRole("button", { name: "设为封面" })).toBeNull();
      expect(preview.queryByRole("button", { name: "恢复默认" })).toBeNull();
    } finally {
      images.mockRestore();
    }
  });

  it("渲染 Mod 名称、大图与元数据", () => {
    const { view } = setup();
    expect(screen.getByText("Firefly Summer Skin")).toBeTruthy();
    expect(screen.getByText("已启用")).toBeTruthy();
    expect(screen.getByText("15.0 MB")).toBeTruthy();
    expect(screen.getByText("8 个文件")).toBeTruthy();
    expect(screen.getByText("归属角色")).toBeTruthy();
    expect(screen.getByText("LiquiMod 托管")).toBeTruthy();
    expect(view.container.querySelector(".lm-inspector")).not.toBeNull();
    expect(view.container.querySelector(".lm-info")).not.toBeNull();
    expect(screen.getByRole("button", { name: "移到分类 Firefly Summer Skin" }).textContent).toContain("分类");
  });

  it("点击大开关触发 ontoggle", async () => {
    const p = setup();
    const sw = screen.getByRole("switch");
    expect(sw.classList.contains("lm-sw")).toBe(true);
    await fireEvent.click(sw);
    expect(p.ontoggle).toHaveBeenCalledWith(false);
  });

  it("开关提交中禁用重复提交，禁用原因作为 title", async () => {
    const p = setup({ pending: true });
    const sw = screen.getByRole("switch");
    expect(sw.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(sw);
    expect(p.ontoggle).not.toHaveBeenCalled();
    p.view.unmount();

    const p2 = setup({ disabledReason: "请先配置 Mods 目录" });
    const sw2 = screen.getByRole("switch");
    expect(sw2.hasAttribute("disabled")).toBe(true);
    expect(sw2.getAttribute("title")).toBe("请先配置 Mods 目录");
  });

  it("打开目录按钮只触发 onopen，不直接调用 api.openModFolder", async () => {
    const apiModule = (await import("$lib/api")) as unknown as {
      openModFolder: ReturnType<typeof vi.fn>;
    };
    const p = setup();
    await fireEvent.click(screen.getByText("打开目录"));
    expect(p.onopen).toHaveBeenCalledTimes(1);
    expect(apiModule.openModFolder).not.toHaveBeenCalled();
  });

  it("关闭按钮触发 onclose", async () => {
    const onclose = vi.fn();
    setup({ onclose });
    await fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it("无封面显示占位，封面加载失败回退占位且不残留旧图", async () => {
    const first = setup({ mod: { ...mockMod, thumb: null } });
    expect(first.view.container.querySelector(".lm-info-noart")).not.toBeNull();
    screen.getByText("暂无预览图");
    first.view.unmount();

    const second = setup({ mod: { ...mockMod, thumb: "data:image/png;base64,BBB" } });
    const img = second.view.container.querySelector(".lm-zoom img") as HTMLImageElement;
    expect(img).not.toBeNull();
    await fireEvent.error(img);
    await waitFor(() =>
      expect(second.view.container.querySelector(".lm-info-noart")).not.toBeNull(),
    );
    expect(second.view.container.querySelector(".lm-zoom")).toBeNull();
  });

  it("空态时显示未选中提示", () => {
    setup({ mod: null });
    expect(screen.getByText("未选中 Mod")).toBeTruthy();
  });

  it("游戏运行期间锁定 LiquiMod 文件变体", () => {
    setup({
      mod: {
        ...mockMod,
        enabled: false,
        variants: [{ name: "Option A" }],
        active_variant: "Option A",
      },
      variantLocked: true,
      onvariantchange: vi.fn(async () => {}),
    });
    const btn = screen.getByRole("button", { name: "Option A" });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/游戏运行期间暂不可切换文件变体/)).toBeTruthy();
  });

  it("异步图集返回前核对选中 ID，晚到的旧图不显示", async () => {
    const oldDeferred: Array<(v: any[]) => void> = [];
    const imagesSpy = vi.spyOn(api, "getModImages").mockImplementation((id: number) => {
      if (id === 101) {
        return new Promise<any[]>((resolve) => oldDeferred.push(resolve));
      }
      return Promise.resolve([]);
    });
    const keysSpy = vi.spyOn(api, "getModKeys").mockResolvedValue([]);
    const props = {
      mod: mockMod,
      categories: [],
      ontoggle: vi.fn(),
      onrename: vi.fn(async () => true),
      onuninstall: vi.fn(async () => {}),
      onopen: vi.fn(),
      onmove: vi.fn(),
    };
    const view = render(ModDetailPane, { props });
    await view.rerender({ ...props, mod: { ...mockMod, id: 102, name: "Second Mod" } });
    await waitFor(() => expect(screen.getByText("Second Mod")).toBeTruthy());
    oldDeferred[0]?.([
      {
        filename: "old-gallery.png",
        relative_path: "old-gallery.png",
        data_url: "data:image/png;base64,OLD",
        is_cover: false,
      },
    ]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "预览 old-gallery.png" })).toBeNull();
    expect(screen.getByText("Second Mod")).toBeTruthy();
    imagesSpy.mockRestore();
    keysSpy.mockRestore();
  });

  it("后台刷新返回同一 id 的新 Mod 对象时保留正在输入的重命名", async () => {
    const imagesSpy = vi.spyOn(api, "getModImages").mockResolvedValue([]);
    const keysSpy = vi.spyOn(api, "getModKeys").mockResolvedValue([]);
    const p = setup({ mod: { ...mockMod, enabled: false } });
    await fireEvent.click(screen.getByRole("button", { name: "重命名 Firefly Summer Skin" }));
    expect(screen.getByLabelText("新名字 Firefly Summer Skin")).toBeTruthy();
    await p.view.rerender({
      mod: { ...mockMod, enabled: false, size_bytes: 16 * 1024 * 1024 },
      categories: [],
      ontoggle: vi.fn(),
      onrename: vi.fn(async () => true),
      onuninstall: vi.fn(async () => {}),
      onopen: vi.fn(),
      onmove: vi.fn(),
    });
    expect(screen.getByLabelText("新名字 Firefly Summer Skin")).toBeTruthy();
    imagesSpy.mockRestore();
    keysSpy.mockRestore();
  });
});
