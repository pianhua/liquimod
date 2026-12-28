import { render, screen, fireEvent, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CharacterDetail from "./CharacterDetail.svelte";
import { invoke } from "@tauri-apps/api/core";
import type { CharacterSummary, ModDto } from "$lib/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const character: CharacterSummary = {
  internal_name: "Acheron",
  display_name: "Acheron",
  image: "acheron.png",
  total: 1,
  enabled: 0,
};

const mockedInvoke = vi.mocked(invoke);

function setViewport(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
}

function makeMod(over: Partial<ModDto> & { id: number; name: string }): ModDto {
  return {
    enabled: false,
    installed_at: 1700000000,
    thumb: null,
    size_bytes: 1024 * 1024,
    file_count: 3,
    path: `C:/mods/${over.id}`,
    category_id: null,
    note: null,
    cover_image: null,
    ...over,
  };
}

function baseProps(over: Record<string, unknown> = {}) {
  return {
    character,
    categories: [],
    modsDirConfigured: true,
    onback: vi.fn(),
    onconfigured: vi.fn(),
    ...over,
  };
}

function listCount(): number {
  return mockedInvoke.mock.calls.filter((c) => c[0] === "list_mods").length;
}

// jsdom 的 <dialog> 未实现 showModal/close，测试里补一个最小实现
beforeEach(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    };
  }
  mockedInvoke.mockReset();
  (window as any).__TAURI_INTERNALS__ = {};
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: 1024,
  });
  document.body.innerHTML = "";
});

describe("CharacterDetail", () => {
  function renderTwoMods(mode: "list" | "gallery" = "list") {
    setViewport(1280);
    localStorage.setItem("liquimod_character_detail_view_mode", mode);
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd === "list_mods") return [
        makeMod({ id: 10, name: "当前外观", enabled: true }),
        makeMod({ id: 20, name: "另一个外观" }),
      ];
      return [];
    });
    return render(CharacterDetail, { props: baseProps() });
  }

  it("读取失败时优先显示错误，重新加载成功后显示 Mod", async () => {
    let fail = true;
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd !== "list_mods") return [];
      if (fail) throw new Error("读取超时");
      return [makeMod({ id: 10, name: "重新加载的外观" })];
    });
    render(CharacterDetail, { props: baseProps() });
    expect(await screen.findByRole("alert")).toHaveTextContent("读取超时");
    expect(screen.queryByText("还没有 Mod")).toBeNull();
    fail = false;
    await fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
    expect(await screen.findByRole("listitem", { name: "重新加载的外观" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("焦点移到另一行后，空格只切换焦点所在行一次", async () => {
    renderTwoMods();
    const row = await screen.findByRole("listitem", { name: "另一个外观" });
    row.focus();
    await fireEvent.keyDown(row, { key: " " });
    expect(mockedInvoke.mock.calls.filter(([cmd]) => cmd === "set_mod_enabled")).toEqual([
      ["set_mod_enabled", { id: 20, enabled: true }],
    ]);
  });

  it("网格按空格打开预览，不联动启停，关闭后焦点返回卡片", async () => {
    const { container } = renderTwoMods("gallery");
    const row = await screen.findByRole("listitem", { name: "另一个外观" });
    row.focus();
    await fireEvent.keyDown(row, { key: " " });
    await waitFor(() => expect(container.querySelector(".lm-overlay .lm-caption button")).toHaveFocus());
    expect(mockedInvoke.mock.calls.filter(([cmd]) => cmd === "set_mod_enabled")).toHaveLength(0);
    await fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    expect(row).toHaveFocus();
  });

  it("详情分隔条可以用键盘调整，边界生效且不会触发 Mod 快捷键", async () => {
    renderTwoMods();
    const separator = await screen.findByRole("separator", { name: "拖拽调节详情面板宽度" });
    expect(separator).toHaveAttribute("tabindex", "0");
    const initial = Number(separator.getAttribute("aria-valuenow"));
    separator.focus();
    await fireEvent.keyDown(separator, { key: "ArrowLeft" });
    expect(Number(separator.getAttribute("aria-valuenow"))).toBeGreaterThan(initial);
    await fireEvent.keyDown(separator, { key: "Home" });
    expect(separator).toHaveAttribute("aria-valuenow", "300");
    expect(localStorage.getItem("liquimod_detail_pane_width")).toBe("300");
    await fireEvent.keyDown(separator, { key: " " });
    expect(mockedInvoke.mock.calls.filter(([cmd]) => cmd === "set_mod_enabled")).toHaveLength(0);
  });

  it("拖动列表被系统取消时不保存预排结果", async () => {
    const { container } = renderTwoMods();
    const [handle] = await screen.findAllByRole("button", { name: "拖拽手柄" });
    await fireEvent.pointerDown(handle, { button: 0, clientY: 0, pointerId: 1 });
    await fireEvent.pointerMove(window, { clientY: 100, pointerId: 1 });
    expect(container.querySelector(".lm-dragpreview")).toBeTruthy();
    await fireEvent.pointerCancel(window, { pointerId: 1 });
    expect(container.querySelector(".lm-dragpreview")).toBeNull();
    expect(mockedInvoke.mock.calls.filter(([cmd]) => cmd === "reorder_mods")).toHaveLength(0);
    expect(document.body.style.userSelect).toBe("");
  });

  it("加载并渲染 Mod 列表", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 7, name: "Summer Skin" })];
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByText("Summer Skin").length).toBeGreaterThan(0));
    expect(mockedInvoke).toHaveBeenCalledWith("list_mods", { character: "Acheron", categoryId: null });
  });

  it("点击开关调用 set_mod_enabled 并更新状态", async () => {
    const list = [makeMod({ id: 7, name: "Summer Skin", enabled: false })];
    mockedInvoke.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "list_mods") return list.map((m) => ({ ...m }));
      if (cmd === "set_mod_enabled") {
        const target = list.find((m) => m.id === args.id);
        if (target) target.enabled = args.enabled;
        return undefined;
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByRole("switch").length).toBeGreaterThan(0));
    await fireEvent.click(screen.getAllByRole("switch")[0]);
    expect(mockedInvoke).toHaveBeenCalledWith("set_mod_enabled", { id: 7, enabled: true });
    await waitFor(() =>
      expect(screen.getAllByRole("switch")[0].getAttribute("aria-checked")).toBe("true"),
    );
  });

  it("宽窗列表模式默认选中首个启用项并停靠展示详情与元数据", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") {
        return [
          makeMod({ id: 11, name: "First Mod", enabled: true, size_bytes: 1048576, file_count: 5 }),
          makeMod({ id: 12, name: "Second Mod", enabled: false, size_bytes: 2048576, file_count: 8 }),
        ];
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    const { container } = render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByText("First Mod").length).toBeGreaterThanOrEqual(1));
    await waitFor(() => expect(screen.getByText("占用体积")).toBeTruthy());
    expect(screen.getByText("5 个文件")).toBeTruthy();
    expect(screen.getByText("1.0 MB")).toBeTruthy();
    // 停靠模式：无遮罩、无覆盖抽屉，有可调宽分隔条
    expect(container.querySelector(".lm-overlay")).toBeNull();
    expect(container.querySelector(".lm-shade")).toBeNull();
    expect(screen.getByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeTruthy();
  });

  it("未配置 mods_dir 时显示配置目录警告并禁用开关", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 5, name: "Need Dir" })];
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps({ modsDirConfigured: false }) });
    expect(await screen.findByText("尚未配置 3Dmigoto Mods 目录")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("button", { name: "配置目录" })).toBeTruthy());
    expect(screen.queryByText("选择目录")).toBeNull();
    const sw = (await screen.findAllByRole("switch"))[0];
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(sw.getAttribute("title")).toBe("请先配置 Mods 目录");
  });

  it.each(["list", "gallery"])("%s 定位按当前排序循环，只在明确要求时显示被筛掉的启用项", async (mode) => {
    localStorage.setItem("liquimod_character_detail_view_mode", mode);
    const entries = [
      makeMod({ id: 10, name: "星海 A", enabled: true }),
      makeMod({ id: 20, name: "月夜", enabled: true }),
      makeMod({ id: 30, name: "星海 B", enabled: true, is_favorite: true }),
      makeMod({ id: 40, name: "星海 C" }),
    ];
    mockedInvoke.mockImplementation(async (cmd) => cmd === "list_mods" ? entries : []);
    const { container } = render(CharacterDetail, {
      props: baseProps({ query: "星海", gameRunning: true, warnMultipleEnabled: false }),
    });
    await screen.findByRole("listitem", { name: "星海 C" });
    await fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    const bar = screen.getByRole("toolbar", { name: "批量操作栏" });
    const locate = screen.getByRole("button", { name: "定位已启用 Mod" });
    for (const name of ["星海 B", "星海 A", "星海 B"]) {
      await fireEvent.click(locate);
      expect(screen.getByRole("listitem", { name })).toHaveFocus();
      expect(locate).toHaveAccessibleName(/下一项，定位下一个已启用 Mod/);
      expect(screen.getAllByRole("listitem")).toHaveLength(3);
      expect(bar).toHaveTextContent("已选中 3 项");
      expect(container.querySelector(".lm-inspector")).toBeNull();
    }
    await fireEvent.click(screen.getByRole("button", { name: "筛选外 1 项已启用，清除筛选并定位" }));
    expect(screen.getByRole("listitem", { name: "月夜" })).toHaveFocus();
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(bar).toHaveTextContent("已选中 3 项");
    expect(screen.queryByRole("button", { name: /清除筛选并定位/ })).toBeNull();
    expect(listCount()).toBe(1);
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "set_mod_enabled")).toBe(false);
  });

  it("只看未启用时仍可定位启用项，取消筛选后不自动启停", async () => {
    renderTwoMods();
    await screen.findByRole("button", { name: "定位已启用 Mod" });
    await fireEvent.click(screen.getByRole("button", { name: "未启用" }));
    expect(screen.queryByRole("button", { name: "定位已启用 Mod" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "筛选外 1 项已启用，清除筛选并定位" }));
    expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("listitem", { name: "当前外观" })).toHaveFocus();
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "set_mod_enabled")).toBe(false);
  });

  it.each(["list", "gallery"])("%s 启停后焦点跟随可见项，筛选清空后停在恢复操作", async (mode) => {
    localStorage.setItem("liquimod_character_detail_view_mode", mode);
    const entries = ["第一项", "第二项", "第三项"].map((name, i) =>
      makeMod({ name, id: i + 1, enabled: true }));
    mockedInvoke.mockImplementation(async (cmd, args) => {
      if (cmd === "list_mods") return entries.map((m) => ({ ...m }));
      if (cmd === "set_mod_enabled") {
        const { id, enabled } = args as { id: number; enabled: boolean };
        entries[id - 1].enabled = enabled;
      }
      return [];
    });
    render(CharacterDetail, { props: baseProps() });
    await screen.findByRole("listitem", { name: "第三项" });
    await fireEvent.click(screen.getByRole("button", { name: "已启用" }));
    for (const [name, next] of [["第二项", "第三项"], ["第三项", "第一项"], ["第一项", null]]) {
      const control = screen.getByRole("switch", { name: `启用 ${name}` });
      control.focus();
      await fireEvent.click(control);
      const fallback = next
        ? screen.getByRole("listitem", { name: next })
        : await screen.findByRole("button", { name: "清除筛选" });
      await waitFor(() => expect(fallback).toHaveFocus());
    }
  });

  it("启停等待期间用户移到其他按钮，晚到结果不夺回焦点", async () => {
    const mod = makeMod({ id: 28, name: "特效" });
    let finish!: () => void;
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd === "list_mods") return [{ ...mod }];
      if (cmd === "set_mod_enabled") {
        await new Promise<void>((resolve) => { finish = resolve; });
        mod.enabled = true;
      }
      return [];
    });
    render(CharacterDetail, { props: baseProps() });
    const control = await screen.findByRole("switch", { name: "启用 特效" });
    control.focus();
    await fireEvent.click(control);
    expect(control).toBeDisabled();
    const other = screen.getByRole("button", { name: "更多操作" });
    other.focus();
    finish();
    await waitFor(() => expect(control).toBeEnabled());
    expect(other).toHaveFocus();
  });

  it("支持 query 属性过滤 Mod 列表", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") {
        return [
          makeMod({ id: 11, name: "Summer Bikini", enabled: true }),
          makeMod({ id: 12, name: "Winter Coat", enabled: false }),
        ];
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps({ query: "Winter" }) });
    await waitFor(() => expect(screen.getAllByText("Winter Coat").length).toBeGreaterThanOrEqual(1));
    expect(screen.queryByText("Summer Bikini")).toBeNull();
  });

  it("多个 Mod 启用时显示内联信息条，点击了解风险打开说明且不再提供互斥模式", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") {
        return [
          makeMod({ id: 21, name: "Mod A", enabled: true, installed_at: 1 }),
          makeMod({ id: 22, name: "Mod B", enabled: true, installed_at: 2 }),
        ];
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps({ warnMultipleEnabled: true }) });
    expect(await screen.findByText("已同时启用 2 个 Mod")).toBeTruthy();
    expect(screen.queryByText("多 Mod")).toBeNull();
    expect(screen.queryByText("单选互斥换装")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "了解风险" }));
    await waitFor(() => expect(screen.getByText(/2 个 Mod 同时启用，可能修改相同的外观或材质/)).toBeTruthy());
  });

  it("外部源离线时显示汇总信息条并禁用对应开关", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") {
        return [
          makeMod({ id: 41, name: "外部外观", storage_kind: "external", source_available: false }),
          makeMod({ id: 42, name: "离线外观", storage_kind: "external", source_available: false }),
        ];
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    expect(await screen.findByText("2 个外部 Mod 的源目录不可用")).toBeTruthy();
    const sw = (await screen.findAllByRole("switch"))[0];
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(sw.getAttribute("title")).toBe("外部源离线");
  });

  it("离线外部 Mod 的双击、右键和批量入口与开关一致", async () => {
    const offline = makeMod({ id: 43, name: "离线来源", storage_kind: "external", source_available: false });
    mockedInvoke.mockImplementation(async (cmd) => cmd === "list_mods" ? [offline] : []);
    const { container } = render(CharacterDetail, { props: baseProps() });
    await screen.findByText("1 个外部 Mod 的源目录不可用");
    const row = container.querySelector<HTMLElement>('[data-mod-id="43"]')!;
    await fireEvent.dblClick(row);
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "open_mod_folder")).toBe(false);

    await fireEvent.contextMenu(row);
    for (const name of ["在资源管理器中定位", "启用此 Mod"]) {
      const item = await screen.findByRole("menuitem", { name: new RegExp(name) });
      expect(item.hasAttribute("disabled")).toBe(true);
      expect(item.getAttribute("title")).toContain("离线");
    }
    await fireEvent.keyDown(window, { key: "Escape" });
    await fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    const bar = within(screen.getByRole("toolbar", { name: "批量操作栏" }));
    const enable = bar.getByRole("button", { name: "启用" });
    expect(enable.hasAttribute("disabled")).toBe(true);
    expect(enable.getAttribute("title")).toContain("离线");
    expect(bar.getByRole("button", { name: "断开" })).toBeTruthy();
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "set_mod_enabled")).toBe(false);
  });

  it.each(["选中", "全部"])("%s启用仅处理可用来源，提交中不会重复启用", async (scope) => {
    const entries = [
      makeMod({ id: 51, name: "可用外观" }),
      makeMod({ id: 52, name: "已启用外观", enabled: true }),
      makeMod({ id: 53, name: "外部外观", storage_kind: "external", source_available: false }),
    ];
    let resolveEnable!: () => void;
    const waiting = new Promise<void>((resolve) => { resolveEnable = resolve; });
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd === "list_mods") return entries;
      if (cmd === "set_mod_enabled") return waiting;
      return [];
    });
    const props = baseProps();
    render(CharacterDetail, { props });
    await screen.findByText("1 个外部 Mod 的源目录不可用");
    if (scope === "选中") {
      await fireEvent.keyDown(window, { key: "a", ctrlKey: true });
      const bar = within(screen.getByRole("toolbar", { name: "批量操作栏" }));
      const enable = bar.getByRole("button", { name: "启用" });
      expect(enable.getAttribute("title")).toContain("跳过 1 个离线");
      await fireEvent.click(enable);
      expect(enable.hasAttribute("disabled")).toBe(true);
    } else {
      await fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
      await fireEvent.click(screen.getByRole("menuitem", { name: "全部启用 跳过 1 个离线来源" }));
    }
    expect(screen.getAllByRole("switch", { name: "启用 可用外观" })[0].hasAttribute("disabled")).toBe(true);
    resolveEnable();
    await waitFor(() => expect(props.onconfigured).toHaveBeenCalledTimes(1));
    expect(mockedInvoke.mock.calls.filter(([cmd]) => cmd === "set_mod_enabled")).toEqual([
      ["set_mod_enabled", { id: 51, enabled: true }],
    ]);
  });

  it("批量确认区分托管与外部来源，列表刷新后旧的确认失效", async () => {
    let entries = [
      makeMod({ id: 61, name: "托管外观" }),
      makeMod({ id: 62, name: "外部外观", storage_kind: "external", source_available: true }),
    ];
    mockedInvoke.mockImplementation(async (cmd) => cmd === "list_mods" ? entries : []);
    const props = baseProps();
    const { rerender } = render(CharacterDetail, { props });
    await screen.findAllByText("外部外观");
    await fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    const bar = within(screen.getByRole("toolbar", { name: "批量操作栏" }));
    await fireEvent.click(bar.getByRole("button", { name: /卸载/ }));
    expect(screen.getByRole("dialog").textContent?.replace(/\s+/g, " ")).toMatch(/1 个托管 Mod.*物理删除.*1 个外部 Mod.*源文件不会被删除/);
    entries = entries.slice(1);
    await rerender({ ...props, libraryRevision: 1 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(bar.getByText("已选中 1 项")).toBeTruthy();
    expect(bar.getByRole("button", { name: "断开" })).toBeTruthy();
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "uninstall_mod")).toBe(false);
  });

  it("游戏运行期间保留启停但禁用导入与文件变更操作", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 31, name: "Runtime Mod", enabled: false })];
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps({ gameRunning: true }) });
    await waitFor(() => expect(screen.getAllByRole("switch").length).toBeGreaterThan(0));
    const importBtn = screen.getByRole("button", { name: /导入 Mod/ });
    expect(importBtn.hasAttribute("disabled")).toBe(true);
    // 更多菜单中的导入项也禁用
    await fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    expect(screen.getByRole("menuitem", { name: "导入压缩包" }).hasAttribute("disabled")).toBe(true);
    // 开关仍可操作
    expect(screen.getAllByRole("switch")[0].hasAttribute("disabled")).toBe(false);
    // 重命名/卸载被禁用
    const renameBtns = screen.getAllByRole("button", { name: "重命名 Runtime Mod" });
    expect(renameBtns.length).toBeGreaterThan(0);
    expect(renameBtns.every((b) => b.hasAttribute("disabled"))).toBe(true);
    const removeBtns = screen.getAllByRole("button", { name: "卸载 Runtime Mod" });
    expect(removeBtns.length).toBeGreaterThan(0);
    expect(removeBtns.every((b) => b.hasAttribute("disabled"))).toBe(true);
  });

  it("支持在卡片网格与列表视图之间切换", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 101, name: "Gallery Mod", enabled: true })];
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getByRole("region", { name: "Mod 列表" })).toBeDefined());
    const listBtn = screen.getByRole("button", { name: "列表视图" });
    expect(listBtn.getAttribute("aria-pressed")).toBe("true");
    const gridBtn = screen.getByRole("button", { name: "卡片网格视图" });
    await fireEvent.click(gridBtn);
    expect(screen.getByRole("region", { name: "Mod 卡片网格" })).toBeDefined();
    expect(localStorage.getItem("liquimod_character_detail_view_mode")).toBe("gallery");
    await fireEvent.click(listBtn);
    expect(screen.getByRole("region", { name: "Mod 列表" })).toBeDefined();
  });

  it("停靠模式可收起详情并在重新选择后展开，关闭后恢复行焦点", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 102, name: "Collapsible Mod", enabled: true })];
      if (cmd === "get_characters") return [];
      return null;
    });
    const { container } = render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeTruthy());
    expect(container.querySelector(".lm-inspector")).not.toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    await waitFor(() => expect(screen.queryByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeNull());
    expect(container.querySelector(".lm-inspector")).toBeNull();
    expect(document.activeElement?.getAttribute("data-mod-id")).toBe("102");
    await fireEvent.click(screen.getByRole("listitem"));
    expect(screen.getByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeTruthy();
  });

  it("窄窗列表模式初次进入不自动覆盖列表，选中后弹出抽屉，关闭后恢复行焦点", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(800);
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 201, name: "Narrow Mod", enabled: true })];
      if (cmd === "get_characters") return [];
      return null;
    });
    const { container } = render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByText("Narrow Mod").length).toBeGreaterThan(0));
    expect(container.querySelector(".lm-inspector")).toBeNull();
    expect(container.querySelector(".lm-shade")).toBeNull();
    await fireEvent.click(screen.getByRole("listitem"));
    await waitFor(() => expect(container.querySelector(".lm-inspector.lm-overlay")).not.toBeNull());
    expect(container.querySelector(".lm-shade")).not.toBeNull();
    expect(screen.queryByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "关闭详情浮层" }));
    await waitFor(() => expect(container.querySelector(".lm-overlay")).toBeNull());
    expect(document.activeElement?.getAttribute("data-mod-id")).toBe("201");
  });

  it("1049/1050 断点只切换停靠与覆盖摆放，不改变抽屉开合状态", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 301, name: "Breakpoint Mod", enabled: true })];
      if (cmd === "get_characters") return [];
      return null;
    });
    const { container } = render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(container.querySelector(".lm-inspector")).not.toBeNull());
    expect(container.querySelector(".lm-overlay")).toBeNull();
    setViewport(1049);
    await waitFor(() => expect(container.querySelector(".lm-inspector.lm-overlay")).not.toBeNull());
    expect(container.querySelector(".lm-shade")).not.toBeNull();
    setViewport(1050);
    await waitFor(() => expect(container.querySelector(".lm-overlay")).toBeNull());
    expect(screen.getByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeTruthy();
    // 关闭后改变宽度不重新打开
    await fireEvent.click(screen.getByRole("button", { name: "关闭详情" }));
    await waitFor(() => expect(container.querySelector(".lm-inspector")).toBeNull());
    setViewport(900);
    await waitFor(() => expect(container.querySelector(".lm-shade")).toBeNull());
    setViewport(1280);
    expect(container.querySelector(".lm-inspector")).toBeNull();
  });

  it("连续点击同一开关只提交一次", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    const list = [makeMod({ id: 7, name: "Race Mod", enabled: false })];
    let enableCalls = 0;
    const enableDeferred: Array<() => void> = [];
    mockedInvoke.mockImplementation((cmd: string, args?: any) => {
      if (cmd === "list_mods") return Promise.resolve(list.map((m) => ({ ...m })));
      if (cmd === "set_mod_enabled") {
        enableCalls++;
        return new Promise<void>((resolve) => {
          enableDeferred.push(() => {
            const target = list.find((m) => m.id === args.id);
            if (target) target.enabled = args.enabled;
            resolve();
          });
        });
      }
      if (cmd === "get_characters") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByRole("switch").length).toBeGreaterThan(0));
    const sw = screen.getAllByRole("switch")[0];
    await fireEvent.click(sw);
    await fireEvent.click(sw);
    expect(enableCalls).toBe(1);
    enableDeferred[0]?.();
    await waitFor(() => expect(screen.getAllByRole("switch")[0].getAttribute("aria-checked")).toBe("true"));
  });

  it("开关提交失败时保留错误并重取真值", async () => {
    mockedInvoke.mockImplementation((cmd: string) => {
      if (cmd === "list_mods") return Promise.resolve([makeMod({ id: 8, name: "Failing Mod", enabled: false })]);
      if (cmd === "set_mod_enabled") return Promise.reject(new Error("磁盘只读"));
      if (cmd === "get_characters") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByRole("switch").length).toBeGreaterThan(0));
    await fireEvent.click(screen.getAllByRole("switch")[0]);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("磁盘只读"));
    expect(screen.getAllByRole("switch")[0].getAttribute("aria-checked")).toBe("false");
    expect(listCount()).toBeGreaterThanOrEqual(2);
  });

  it("清空列表时清空详情，选中项消失时回退到可见项", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    let listCalls = 0;
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") {
        listCalls++;
        if (listCalls === 1) {
          return [
            makeMod({ id: 41, name: "Mod Alpha", enabled: true }),
            makeMod({ id: 42, name: "Mod Beta", enabled: false }),
          ];
        }
        if (listCalls === 2) return [makeMod({ id: 42, name: "Mod Beta", enabled: false })];
        return [];
      }
      if (cmd === "set_mod_enabled") return undefined;
      if (cmd === "get_characters") return [];
      return null;
    });
    const { container } = render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(container.querySelector(".lm-modname b")?.textContent).toBe("Mod Alpha"));
    await fireEvent.click(screen.getAllByRole("switch", { name: "启用 Mod Alpha" })[0]);
    await waitFor(() => expect(container.querySelector(".lm-modname b")?.textContent).toBe("Mod Beta"));
    await fireEvent.click(screen.getAllByRole("switch", { name: "启用 Mod Beta" })[0]);
    await waitFor(() => expect(container.querySelector(".lm-inspector")).toBeNull());
    expect(container.querySelector(".lm-shade")).toBeNull();
  });

  it("汇总对象替换不重复加载，首轮请求被仓库更新取代后仍能初始化详情", async () => {
    setViewport(1280);
    let resolveOld!: (list: ModDto[]) => void;
    let first = true;
    mockedInvoke.mockImplementation(async (cmd) => {
      if (cmd !== "list_mods") return [];
      if (first) {
        first = false;
        return new Promise((resolve) => { resolveOld = resolve; });
      }
      return [makeMod({ id: 3, name: "最新的启用项", enabled: true })];
    });
    const { rerender, container } = render(CharacterDetail, { props: baseProps({ libraryRevision: 1 }) });
    await waitFor(() => expect(listCount()).toBe(1));
    await rerender(baseProps({ character: { ...character, total: 2 }, libraryRevision: 1 }));
    expect(listCount()).toBe(1);
    await rerender(baseProps({ libraryRevision: 2 }));
    await screen.findByRole("listitem", { name: "最新的启用项" });
    resolveOld([makeMod({ id: 1, name: "过时的条目" })]);
    await waitFor(() => expect(container.querySelector(".lm-inspector")).toHaveTextContent("最新的启用项"));
    expect(listCount()).toBe(2);
    expect(screen.queryByText("过时的条目")).toBeNull();
  });

  it("切换角色后忽略旧角色的晚到响应", async () => {
    const acheronDeferred: Array<(v: ModDto[]) => void> = [];
    mockedInvoke.mockImplementation((cmd: string, args?: any) => {
      if (cmd === "list_mods") {
        if (args?.character === "Acheron") {
          return new Promise<ModDto[]>((resolve) => acheronDeferred.push(resolve));
        }
        return Promise.resolve([makeMod({ id: 51, name: "Bronya Mod", enabled: true })]);
      }
      if (cmd === "get_characters") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    const props = baseProps();
    const view = render(CharacterDetail, { props });
    const bronya: CharacterSummary = {
      internal_name: "Bronya",
      display_name: "Bronya",
      image: "bronya.png",
      total: 1,
      enabled: 1,
    };
    await view.rerender({ ...props, character: bronya });
    await waitFor(() => expect(screen.getAllByText("Bronya Mod").length).toBeGreaterThan(0));
    acheronDeferred[0]?.([makeMod({ id: 50, name: "Old Acheron Mod", enabled: true })]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Old Acheron Mod")).toBeNull();
    expect(screen.getAllByText("Bronya Mod").length).toBeGreaterThan(0);
  });

  it("导入主按钮优先调用 onimport，未提供时打开导入菜单", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 61, name: "Import Mod", enabled: true })];
      if (cmd === "get_characters") return [];
      return null;
    });
    const onimport = vi.fn();
    const first = render(CharacterDetail, { props: baseProps({ onimport }) });
    await waitFor(() => expect(screen.getAllByText("Import Mod").length).toBeGreaterThan(0));
    await fireEvent.click(screen.getByRole("button", { name: /导入 Mod/ }));
    expect(onimport).toHaveBeenCalledTimes(1);
    expect(onimport.mock.calls[0][0]?.type).toBe("click");
    first.unmount();

    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByText("Import Mod").length).toBeGreaterThan(0));
    await fireEvent.click(screen.getByRole("button", { name: /导入 Mod/ }));
    expect(screen.getByRole("menuitem", { name: "导入压缩包" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "导入文件夹" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "连接外部目录" })).toBeTruthy();
  });

  it("零 Mod 时空态导入按钮把点击事件交给 onimport", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [];
      if (cmd === "get_characters") return [];
      return null;
    });
    const onimport = vi.fn();
    render(CharacterDetail, { props: baseProps({ onimport }) });
    await waitFor(() => expect(screen.getByText("还没有 Mod")).toBeTruthy());
    const buttons = screen.getAllByRole("button", { name: /导入 Mod/ });
    const emptyButton = buttons.find((b) => b.className.includes("lm-outline"));
    expect(emptyButton).toBeTruthy();
    await fireEvent.click(emptyButton!);
    expect(onimport).toHaveBeenCalledTimes(1);
    expect(onimport.mock.calls[0][0]?.type).toBe("click");
  });

  it("应用预设后刷新详情并回调 onapplied", async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return [makeMod({ id: 71, name: "Preset Mod", enabled: true })];
      if (cmd === "list_presets") return [{ id: 1, name: "日常", created_at: 0 }];
      if (cmd === "apply_preset") return { applied: 1, failed: 0, errors: [] };
      if (cmd === "get_characters") return [];
      return null;
    });
    const onapplied = vi.fn();
    render(CharacterDetail, { props: baseProps({ onapplied }) });
    await waitFor(() => expect(screen.getAllByText("Preset Mod").length).toBeGreaterThan(0));
    const before = listCount();
    await fireEvent.click(screen.getByRole("button", { name: "预设" }));
    const applyBtn = await screen.findByText("日常");
    await fireEvent.click(applyBtn);
    await waitFor(() => expect(onapplied).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(listCount()).toBeGreaterThan(before));
  });

  it("按 Delete 卸载单个 Mod 前显示应用内确认", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    let removed = false;
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") return removed ? [] : [makeMod({ id: 81, name: "Delete Me", enabled: false })];
      if (cmd === "uninstall_mod") {
        removed = true;
        return undefined;
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByText("Delete Me").length).toBeGreaterThan(0));
    await fireEvent.keyDown(window, { key: "Delete" });
    expect(screen.getByText(/确定要卸载「Delete Me」/)).toBeTruthy();
    expect(mockedInvoke.mock.calls.filter((c) => c[0] === "uninstall_mod")).toHaveLength(0);
    await fireEvent.click(screen.getByRole("button", { name: "确认卸载" }));
    await waitFor(() => expect(mockedInvoke).toHaveBeenCalledWith("uninstall_mod", { id: 81 }));
  });

  it("只勾选一项时 Delete 确认勾选项，不误用详情中的另一项", async () => {
    setViewport(1280);
    const list = [makeMod({ id: 87, name: "详情中的 Mod", enabled: true }), makeMod({ id: 88, name: "勾选的 Mod" })];
    mockedInvoke.mockImplementation(async (cmd) => cmd === "list_mods" ? list : []);
    render(CharacterDetail, { props: baseProps() });
    const row = await screen.findByRole("listitem", { name: "勾选的 Mod" });
    await fireEvent.click(within(row).getByRole("button", { name: "选择此 Mod" }));
    await fireEvent.keyDown(window, { key: "Delete" });
    expect(screen.getByRole("dialog").textContent).toContain("确定要卸载「勾选的 Mod」");
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "uninstall_mod")).toBe(false);
  });

  it("批量 Delete 卸载前显示应用内确认", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    const list = [makeMod({ id: 82, name: "Batch A" }), makeMod({ id: 83, name: "Batch B" })];
    const deleted: number[] = [];
    mockedInvoke.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "list_mods") return list.filter((m) => !deleted.includes(m.id));
      if (cmd === "uninstall_mod") {
        deleted.push(args.id);
        return undefined;
      }
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByText("Batch A").length).toBeGreaterThan(0));
    await fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    await fireEvent.keyDown(window, { key: "Delete" });
    expect(screen.getByText(/确定要批量卸载选中的 2 个 Mod/)).toBeTruthy();
    expect(deleted).toHaveLength(0);
    await fireEvent.click(screen.getByRole("button", { name: "全部卸载" }));
    await waitFor(() => expect(deleted.sort()).toEqual([82, 83]));
  });

  it("焦点在开关或按钮上按 Space 不切换选中行，列表行上仍可切换", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    setViewport(1280);
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === "list_mods") {
        return [
          makeMod({ id: 91, name: "Selected Mod", enabled: false }),
          makeMod({ id: 92, name: "Focused Mod", enabled: false }),
        ];
      }
      if (cmd === "set_mod_enabled") return undefined;
      if (cmd === "get_characters") return [];
      return null;
    });
    render(CharacterDetail, { props: baseProps() });
    await waitFor(() => expect(screen.getAllByRole("switch").length).toBeGreaterThan(1));
    const focusedSwitch = screen.getByRole("switch", { name: "启用 Focused Mod" });
    focusedSwitch.focus();
    await fireEvent.keyDown(focusedSwitch, { key: " " });
    expect(mockedInvoke.mock.calls.filter((c) => c[0] === "set_mod_enabled")).toHaveLength(0);

    await fireEvent.click(screen.getByRole("listitem", { name: "Selected Mod" }));
    const row = screen.getByRole("listitem", { name: "Selected Mod" });
    row.focus();
    await fireEvent.keyDown(row, { key: " " });
    expect(mockedInvoke).toHaveBeenCalledWith("set_mod_enabled", { id: 91, enabled: true });
  });
});
