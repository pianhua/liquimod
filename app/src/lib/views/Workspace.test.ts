import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "../../routes/+page.svelte";
import QuickWindow from "../../routes/quick/+page.svelte";
import { api, type ConfigDto, type ModDto, type ModIndexDto, type QuickIndex } from "$lib/api";
import { installJobs } from "$lib/install.svelte";
import { toasts } from "$lib/toast.svelte";

type Drop = { type: "enter" | "drop" | "over" | "leave"; paths?: string[] };
const native = vi.hoisted(() => ({
  events: new Map<string, (event: { payload: unknown }) => void>(),
  drop: undefined as ((event: { payload: Drop }) => void) | undefined,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    native.events.set(name, handler);
    return () => native.events.delete(name);
  },
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onDragDropEvent: async (handler: typeof native.drop) => {
      native.drop = handler;
      return () => (native.drop = undefined);
    },
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isMaximized: async () => false, onResized: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

const newMod = (id: number, name: string): ModDto => ({
  id, name, enabled: false, installed_at: 0, thumb: null, size_bytes: 10,
  file_count: 1, path: `C:/test/${id}`, category_id: null, note: null, cover_image: null,
});

const ipc = vi.mocked(invoke);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
let mods: ModDto[];
let categoryMods: (id: number) => Promise<ModDto[]>;

beforeEach(() => {
  localStorage.clear();
  installJobs.splice(0);
  mods = [newMod(1, "原有外观")];
  categoryMods = async () => [];
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {} }));
  ipc.mockImplementation(async (cmd, args) => {
    switch (cmd) {
      case "get_config": return {
        library_root: "C:/test/Library", mods_dir: "C:/test/Mods",
        theme: "dark", character_category_name: "角色库",
      } as never;
      case "get_game_status": return { running: false } as never;
      case "list_passwords": return [] as never;
      case "list_tags": return [] as never;
      case "list_categories": return [
        { id: 1, name: "场景", kind: "scene", ord: 1 },
        { id: 2, name: "道具", kind: null, ord: 2 },
        { id: 3, name: "光锥", kind: "lightcone", ord: 0 },
      ] as never;
      case "get_characters": {
        if ((args as { categoryId?: number | null } | undefined)?.categoryId === 3) return [] as never;
        return [
          { internal_name: "Firefly", display_name: "流萤", image: null, total: mods.length, enabled: 0, element: "Fire" },
          { internal_name: "Himeko", display_name: "姬子", image: null, total: 0, enabled: 0, element: "Fire" },
          { internal_name: "Acheron", display_name: "黄泉", image: null, total: 1, enabled: 0, element: "Lightning" },
        ] as never;
      }
      case "list_category_mods": return await categoryMods((args as { categoryId: number }).categoryId) as never;
      case "list_mods": return mods as never;
      case "list_import_destinations": return [] as never;
      case "preview_install": {
        const { path } = args as { path: string };
        return {
          stamp: path, name: path.split("/").at(-1), warnings: [], folder: !path.endsWith(".zip"),
          candidates: path.includes("Unknown") ? [] : [{ target: "Firefly", keyword: "Firefly", source: "ini" }],
        } as never;
      }
      case "install_mod":
        mods = [...mods, newMod(2, "刚安装的外观")];
        return { status: "installed", mod_id: 2, character: "Firefly", warnings: [] } as never;
      default: return null as never;
    }
  });
});

afterEach(() => {
  ipc.mockReset();
  vi.unstubAllGlobals();
});

describe("主窗口整合", () => {
  it("主题保存期间避免重复写入，失败保留原主题，成功后不重新读取角色库", async () => {
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click("设置");
    await fireEvent.click(screen.getByRole("tab", { name: "通用偏好" }));
    const themeGroup = screen.getByRole("group", { name: "界面主题" });
    const theme = within(themeGroup);
    const readCount = () => ipc.mock.calls.filter(([cmd]) => cmd === "get_characters").length;
    const before = readCount();
    const initial = await api.getConfig();
    let reject!: (error: string) => void;
    const write = vi.spyOn(api, "setTheme")
      .mockImplementationOnce(() => new Promise<never>((_, fail) => (reject = fail)))
      .mockResolvedValue({ ...initial, theme: "light" });
    try {
      await fireEvent.click(theme.getByRole("button", { name: "亮色" }));
      await fireEvent.click(theme.getByRole("button", { name: "跟随系统" }));
      await click(/液态玻璃/);
      expect(ipc).not.toHaveBeenCalledWith("set_theme", { appearance: "glass" });
      await click("切换明暗主题");
      expect(write).toHaveBeenCalledTimes(1);
      reject("主题保存失败");
      await waitFor(() => expect(themeGroup).toHaveAttribute("aria-busy", "false"));
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(theme.getByRole("button", { name: "暗色" })).toHaveAttribute("aria-pressed", "true");
      expect(toasts).toContainEqual(expect.objectContaining({ kind: "warn", message: "主题保存失败" }));
      await fireEvent.click(theme.getByRole("button", { name: "亮色" }));
      expect(write).toHaveBeenCalledTimes(2);
      await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
      expect(localStorage.getItem("liquimod_theme")).toBe("light");
      expect(readCount()).toBe(before);
    } finally {
      write.mockRestore();
    }
  });

  it("实验性风格保存失败不改变主题，成功时单独同步小窗，旧刷新不会回滚风格", async () => {
    localStorage.setItem("liquimod_appearance", "glass");
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click("设置");
    await fireEvent.click(screen.getByRole("tab", { name: "通用偏好" }));
    const group = screen.getByRole("group", { name: "视觉风格" });
    const root = document.documentElement;
    const initial = await api.getConfig();
    expect(root.dataset.appearance).toBe("classic");
    expect(localStorage.getItem("liquimod_appearance")).toBe("classic");
    const write = vi.spyOn(api, "setAppearance")
      .mockRejectedValueOnce("外观保存失败")
      .mockResolvedValue({ ...initial, appearance: "glass" });
    const read = vi.spyOn(api, "getConfig");
    try {
      await click(/液态玻璃/);
      await waitFor(() => expect(group).toHaveAttribute("aria-busy", "false"));
      expect(root.dataset.appearance).toBe("classic");
      expect(localStorage.getItem("liquimod_appearance")).toBe("classic");
      expect(toasts).toContainEqual(expect.objectContaining({ kind: "warn", message: "外观保存失败" }));

      let finish!: (config: ConfigDto) => void;
      read.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
      native.events.get("library-changed")?.({ payload: { added: 0, removed: 0 } });
      await tick();
      expect(read).toHaveBeenCalledOnce();
      vi.mocked(emit).mockClear();
      await click(/液态玻璃/);
      await waitFor(() => expect(root.dataset.appearance).toBe("glass"));
      expect(write).toHaveBeenCalledTimes(2);
      expect(write).toHaveBeenCalledWith("glass");
      expect(emit).toHaveBeenCalledWith("quick-theme-changed", { theme: "dark", appearance: "glass" });
      finish(initial);
      await tick();
      expect(root.dataset.appearance).toBe("glass");
      expect(root.dataset.themeChoice).toBe("dark");
      expect(localStorage.getItem("liquimod_appearance")).toBe("glass");
      expect(within(group).getByRole("button", { name: /液态玻璃/ })).toHaveAttribute("aria-pressed", "true");
    } finally {
      write.mockRestore();
      read.mockRestore();
    }
  });

  it("桌面小窗直接接收风格与明暗，进行中的旧索引不能覆盖它们", async () => {
    let finish!: (index: QuickIndex) => void;
    const read = vi.spyOn(api, "quickIndex")
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    try {
      render(QuickWindow);
      await waitFor(() => expect(read).toHaveBeenCalledOnce());
      native.events.get("quick-theme-changed")?.({ payload: { theme: "light", appearance: "glass" } });
      finish({
        game: "hsr", library_root: "C:/test/Library", display_name: "星穹铁道",
        theme: "dark", appearance: "classic", configured: true, warn_multiple: true,
        running: false, mods: [], tags: [],
      });
      await tick();
      expect(document.documentElement.dataset.appearance).toBe("glass");
      expect(document.documentElement.dataset.theme).toBe("light");
      const input = screen.getByRole("searchbox");
      await fireEvent.input(input, { target: { value: "流萤" } });
      native.events.get("quick-theme-changed")?.({ payload: { theme: "dark", appearance: "classic" } });
      await tick();
      expect(document.documentElement.dataset.appearance).toBe("classic");
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(input).toHaveValue("流萤");
      expect(read).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
    }
  });

  it("全局搜索索引失败后保留输入和角色结果，仅在用户重试时重新加载", async () => {
    const read = vi.spyOn(api, "listModIndex")
      .mockRejectedValueOnce(new Error("索引暂时不可用"))
      .mockResolvedValue([{
        id: 1, name: "流萤礼服", character: "Firefly", enabled: false, category_id: null, storage_kind: "managed",
      }]);
    try {
      render(Page);
      await screen.findByRole("button", { name: /^流萤/ });
      await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      const search = await screen.findByRole("combobox", { name: "全局搜索" });
      await fireEvent.input(search, { target: { value: "流萤" } });
      expect(read).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("option", { name: /流萤/ })).toBeVisible();
      await click("重试加载 Mod 索引");
      await screen.findByRole("option", { name: /流萤礼服/ });
      expect(search).toHaveFocus();
      expect(search).toHaveValue("流萤");
      expect(read).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("Mod 索引不可用")).toBeNull();
    } finally {
      read.mockRestore();
    }
  });

  it("搜索中切换仓库版本时不接受晚到的旧索引", async () => {
    let finish!: (items: ModIndexDto[]) => void;
    const item: ModIndexDto = {
      id: 1, name: "新外观", character: "Firefly", enabled: false, category_id: null, storage_kind: "managed",
    };
    const read = vi.spyOn(api, "listModIndex")
      .mockImplementationOnce(() => new Promise((done) => (finish = done)))
      .mockResolvedValue([item]);
    try {
      render(Page);
      await screen.findByRole("button", { name: /^流萤/ });
      await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      const search = await screen.findByRole("combobox", { name: "全局搜索" });
      await fireEvent.input(search, { target: { value: "外观" } });
      native.events.get("library-changed")?.({ payload: { added: 1, removed: 1 } });
      await tick();
      expect(read).toHaveBeenCalledTimes(2);
      finish([{ ...item, name: "旧外观" }]);
      await tick();
      expect(await screen.findByRole("option", { name: /新外观/ })).toBeVisible();
      expect(screen.queryByRole("option", { name: /旧外观/ })).toBeNull();
    } finally {
      read.mockRestore();
    }
  });

  it("单项启停和预设应用都会更新搜索索引，每次只重读一次详情", async () => {
    const read = vi.spyOn(api, "listModIndex").mockResolvedValue([]);
    const list = vi.spyOn(api, "listPresets").mockResolvedValue([{ id: 9, name: "截图", created_at: 1 }]);
    const apply = vi.spyOn(api, "applyPreset").mockResolvedValue({ enabled: 0, disabled: 1 });
    const showSearch = async (expected: number) => {
      await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      const search = await screen.findByRole("combobox", { name: "全局搜索" });
      expect(read).toHaveBeenCalledTimes(expected);
      await fireEvent.keyDown(search, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("combobox", { name: "全局搜索" })).toBeNull());
    };
    const detailsRead = () => ipc.mock.calls.filter(([cmd]) => cmd === "list_mods").length;
    try {
      render(Page);
      await screen.findByRole("button", { name: /^流萤/ });
      await click(/^流萤/);
      const toggle = (await screen.findAllByRole("switch", { name: "启用 原有外观" }))[0];
      await showSearch(1);
      await showSearch(1);
      await fireEvent.click(toggle);
      await waitFor(() => expect(toggle).toBeEnabled());
      await showSearch(2);
      expect(detailsRead()).toBe(2);
      await click(/^预设$/);
      await fireEvent.click(await screen.findByRole("button", { name: "截图 应用预设" }));
      await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
      await showSearch(3);
      expect(detailsRead()).toBe(3);
    } finally {
      read.mockRestore();
      list.mockRestore();
      apply.mockRestore();
    }
  });

  it("收藏请求期间不重复提交，保存失败时通知用户并保持原状", async () => {
    render(Page);
    const button = await screen.findByRole("button", { name: "收藏流萤" });
    let reject!: (error: string) => void;
    ipc.mockImplementationOnce(() => new Promise<never>((_, fail) => (reject = fail)));
    await fireEvent.click(button);
    expect(button).toBeDisabled();
    await fireEvent.click(button);
    expect(ipc.mock.calls.filter(([cmd]) => cmd === "toggle_favorite_character")).toHaveLength(1);
    reject("无法保存收藏");
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(toasts).toContainEqual(expect.objectContaining({ kind: "warn", message: "无法保存收藏" }));
  });

  it("等待收藏时转去搜索，即使请求失败也不把焦点抢回来", async () => {
    render(Page);
    const button = await screen.findByRole("button", { name: "收藏流萤" });
    const field = screen.getByRole("searchbox");
    let reject!: (error: string) => void;
    ipc.mockImplementationOnce(() => new Promise<never>((_, fail) => (reject = fail)));
    button.focus();
    await fireEvent.click(button, { detail: 0 });
    expect(button).toBeDisabled();
    field.focus();
    reject("未能保存");
    await waitFor(() => expect(button).toBeEnabled());
    expect(field).toHaveFocus();
    expect(button).toHaveAttribute("aria-pressed", "false");
  });

  it("清除筛选会同步清空标题栏搜索，紧凑布局在详情往返后保留", async () => {
    const { container } = render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click("紧凑视图");
    await click("火");
    await click("仅看有 Mod");
    await fireEvent.input(screen.getByRole("searchbox"), { target: { value: "没有结果" } });
    await click("清除筛选");
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("button", { name: "全部" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "仅看有 Mod" })).toHaveAttribute("aria-pressed", "false");
    await click(/^流萤/);
    await screen.findByRole("heading", { name: "流萤" });
    await click("后退");
    await screen.findByRole("button", { name: /^流萤/ });
    expect(screen.getByRole("button", { name: "紧凑视图" })).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelectorAll(".lm-grid-compact .lm-character")).toHaveLength(3);
  });

  it("设置打开时隐藏的 Mod 列表不接收空格键，Esc 返回时保留原详情", async () => {
    const width = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 });
    try {
      const { container } = render(Page);
      await screen.findByRole("button", { name: /^流萤/ });
      await click(/^流萤/);
      await screen.findByRole("separator", { name: "拖拽调节详情面板宽度" });
      await click("设置");
      await screen.findByRole("heading", { name: "设置" });
      expect(container.querySelectorAll(".lm-nav [aria-current=page]")).toHaveLength(1);
      await fireEvent.keyDown(window, { key: " " });
      expect(ipc.mock.calls.some(([cmd]) => cmd === "set_mod_enabled")).toBe(false);
      await fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("heading", { name: "设置" })).toBeNull());
      expect(screen.getByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeTruthy();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
    }
  });

  it("后退恢复角色筛选和搜索词", async () => {
    render(Page);
    const card = await screen.findByRole("button", { name: /^流萤/ });
    await click("火");
    await click("仅看有 Mod");
    await fireEvent.input(screen.getByRole("searchbox"), { target: { value: "流" } });
    await fireEvent.click(card);
    await screen.findByRole("heading", { name: "流萤" });
    await click("后退");
    await screen.findByRole("button", { name: /^流萤/ });
    expect(screen.getByRole("button", { name: "火" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "仅看有 Mod" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("searchbox")).toHaveValue("流");
  });

  it("晚到的分类结果不会覆盖当前页面", async () => {
    let finishFirst!: (items: ModDto[]) => void;
    categoryMods = vi.fn(async (id: number) => id === 1
      ? await new Promise<ModDto[]>((resolve) => { finishFirst = resolve; })
      : [newMod(2, "当前选中的分类内容")]);
    render(Page);
    await screen.findByRole("button", { name: "场景" });
    await click("场景");
    await waitFor(() => expect(finishFirst).toBeDefined());
    expect(screen.getByText("正在读取分类内容")).toBeInTheDocument();
    expect(screen.queryByText("暂无 Mod")).toBeNull();
    expect(screen.queryByRole("button", { name: /^流萤/ })).toBeNull();
    await click("道具");
    await screen.findByText("当前选中的分类内容");
    finishFirst([newMod(1, "过期的分类内容")]);
    await tick();
    await waitFor(() => expect(screen.getByText("当前选中的分类内容")).toBeInTheDocument());
    expect(screen.queryByText("过期的分类内容")).toBeNull();
  });

  it("分类读取失败给出重试入口，不显示空仓库提示", async () => {
    categoryMods = vi.fn().mockRejectedValueOnce("目录暂不可用").mockResolvedValueOnce([newMod(6, "重试后可见")]);
    render(Page);
    await screen.findByRole("button", { name: "场景" });
    await click("场景");
    expect(await screen.findByRole("alert")).toHaveTextContent("目录暂不可用");
    expect(screen.queryByText("暂无 Mod")).toBeNull();
    await click("重新加载");
    expect(await screen.findByText("重试后可见")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("详情更多菜单的多选文件夹也进入导入清单", async () => {
    render(Page);
    await fireEvent.click(await screen.findByRole("button", { name: /^流萤/ }));
    await screen.findByRole("switch", { name: /启用 原有外观/ });
    vi.mocked(open).mockResolvedValueOnce(["C:/A", "C:/B"]);
    await click("更多操作");
    await fireEvent.click(screen.getByRole("menuitem", { name: "导入文件夹" }));
    const review = within(await screen.findByRole("dialog", { name: "批量导入" }));
    await waitFor(() => expect(review.getByRole("button", { name: "导入 2 项" })).toBeEnabled());
    expect(installJobs).toHaveLength(0);
    await fireEvent.click(review.getByRole("button", { name: "取消" }));
    expect(screen.getByRole("button", { name: "更多操作" })).toHaveFocus();
  });

  it("混合拖放在确认前不写入，当前批次能追加、去重、跳过和取消", async () => {
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await waitFor(() => expect(native.drop).toBeDefined());
    const drop = (...paths: string[]) => native.drop?.({ payload: { type: "drop", paths } });
    drop("C:/test/A.zip", "C:/test/Unknown");
    await screen.findByText("未匹配");
    expect(installJobs).toHaveLength(0);
    expect(screen.getByRole("button", { name: "导入 2 项" })).toBeDisabled();
    native.drop?.({ payload: { type: "over" } });
    await screen.findByText("松开以添加到清单");
    drop("c:/test/a.zip", "C:/test/Folder");
    await screen.findByText("已忽略 1 个重复来源");
    await click("跳过待处理项");
    expect(screen.getByRole("button", { name: "导入 2 项" })).toBeEnabled();
    await click("取消");
    expect(screen.queryByRole("dialog", { name: "批量导入" })).toBeNull();
    expect(ipc.mock.calls.filter(([cmd]) => cmd === "install_mod")).toHaveLength(0);
  });

  it("多项拖入角色页必须核对，游戏启动时禁止提交，退出后仅安装已确认项", async () => {
    render(Page);
    await fireEvent.click(await screen.findByRole("button", { name: /^流萤/ }));
    await screen.findByRole("switch", { name: /启用 原有外观/ });
    native.drop?.({ payload: { type: "drop", paths: ["C:/test/A.zip", "C:/test/B.zip"] } });
    const review = within(await screen.findByRole("dialog", { name: "批量导入" }));
    await waitFor(() => expect(review.getByRole("button", { name: "导入 2 项" })).toBeEnabled());
    await fireEvent.click(review.getByRole("checkbox", { name: "导入 B.zip" }));
    native.events.get("game-status-changed")?.({ payload: { running: true } });
    await tick();
    expect(review.getByRole("button", { name: "导入 1 项" })).toBeDisabled();
    expect(ipc.mock.calls.filter(([cmd]) => cmd === "install_mod")).toHaveLength(0);
    native.events.get("game-status-changed")?.({ payload: { running: false } });
    await waitFor(() => expect(review.getByRole("button", { name: "导入 1 项" })).toBeEnabled());
    await fireEvent.click(review.getByRole("button", { name: "导入 1 项" }));
    await screen.findByText("刚安装的外观");
    expect(ipc.mock.calls.filter(([cmd]) => cmd === "install_mod")).toEqual([["install_mod", {
      path: "C:/test/A.zip", character: "Firefly", password: null,
      review: { context: { game: "hsr", library_root: "C:/test/Library" }, stamp: "C:/test/A.zip" },
    }]]);
  });
  it("游戏运行时拦下拖放，退出后安装会刷新当前角色详情", async () => {
    render(Page);
    await fireEvent.click(await screen.findByRole("button", { name: /^流萤/ }));
    await screen.findByRole("switch", { name: /启用 原有外观/ });
    await waitFor(() => expect(native.drop).toBeDefined());

    native.drop?.({ payload: { type: "enter", paths: ["C:/test/mod.zip"] } });
    await tick();
    expect(screen.getByText("松开以导入 Mod")).toBeVisible();
    native.drop?.({ payload: { type: "leave" } });
    await tick();
    expect(screen.queryByText("松开以导入 Mod")).toBeNull();
    expect(installJobs).toHaveLength(0);

    native.events.get("game-status-changed")?.({ payload: { running: true } });
    native.drop?.({ payload: { type: "enter", paths: ["C:/test/mod.zip"] } });
    await tick();
    expect(screen.queryByText("松开以导入 Mod")).toBeNull();
    native.drop?.({ payload: { type: "drop", paths: ["C:/test/mod.zip"] } });
    expect(installJobs).toHaveLength(0);

    native.events.get("game-status-changed")?.({ payload: { running: false } });
    native.drop?.({ payload: { type: "drop", paths: ["C:/test/mod.zip"] } });
    await screen.findByText("刚安装的外观");
    expect(ipc).toHaveBeenCalledWith("install_mod", {
      path: "C:/test/mod.zip", character: "Firefly", password: null,
    });
  });

  it("批量标签只提交增量，保存失败保留草稿，游戏运行中不触发部署", async () => {
    mods.push({ ...newMod(2, "外部外观"), storage_kind: "external", source_available: false });
    const tags = [{ id: 3, name: "常用", mod_ids: [1] }, { id: 5, name: "旧标签", mod_ids: [1, 2] }];
    const base = ipc.getMockImplementation()!;
    let writes = 0;
    ipc.mockImplementation(async (cmd, args) => {
      if (cmd === "list_tags") return tags as never;
      if (cmd === "edit_tags") {
        if (!writes++) throw "保存失败，请重试";
        return [tags[0], { id: 6, name: "新标签", mod_ids: [1, 2] }] as never;
      }
      return base(cmd, args);
    });
    render(Page);
    await fireEvent.click(await screen.findByRole("button", { name: /^流萤/ }));
    const checks = await screen.findAllByRole("button", { name: "选择此 Mod" });
    for (const check of checks) await fireEvent.click(check);
    native.events.get("game-status-changed")?.({ payload: { running: true } });
    await click("批量编辑标签");
    expect(screen.getByRole("checkbox", { name: "常用" })).toBePartiallyChecked();
    await fireEvent.click(screen.getByRole("checkbox", { name: "旧标签" }));
    await fireEvent.input(screen.getByLabelText("搜索或新建标签"), { target: { value: " 新标签 " } });
    await click("新建并选中");
    expect(writes).toBe(0);
    await click("保存标签");
    await screen.findByText("保存失败，请重试");
    expect(screen.getByRole("checkbox", { name: "新标签" })).toBeChecked();
    await click("保存标签");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "批量编辑标签" })).toBeNull());
    expect(writes).toBe(2);
    expect(ipc).toHaveBeenCalledWith("edit_tags", {
      context: { game: "hsr", library_root: "C:/test/Library" },
      edit: {
        kind: "assign", mods: mods.map(({ id, name, installed_at }) => ({ id, name, installed_at })),
        add: [], remove: [5], create: ["新标签"],
      },
    });
    expect(ipc.mock.calls.map(([cmd]) => cmd)).not.toEqual(expect.arrayContaining(["set_mod_enabled"]));
  });

  it("全局 Mod 先组合筛选再分页，支持跨页访问和重新筛选", async () => {
    const base = ipc.getMockImplementation()!;
    ipc.mockImplementation(async (cmd, args) => {
      if (cmd === "list_tags") return [{ id: 1, name: "稀有", mod_ids: [85] }] as never;
      if (cmd === "list_mod_index") return Array.from({ length: 85 }, (_, i) => ({
        id: i + 1, name: "外观" + (i + 1), character: "Firefly", category_id: null, enabled: false, storage_kind: "managed",
      })) as never;
      return base(cmd, args);
    });
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await click("Mod");
    const input = screen.getByRole("combobox", { name: "全局搜索" });
    await screen.findByText("1–60 / 85 项");
    expect(screen.getAllByRole("option")).toHaveLength(60);
    await click("下一页搜索结果");
    expect(screen.getByText("61–85 / 85 项")).toBeVisible();
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("外观61");
    await fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("外观60");
    await fireEvent.keyDown(input, { key: "PageDown" });
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("外观61");
    await click("标签筛选");
    await fireEvent.click(await screen.findByRole("checkbox", { name: "稀有" }));
    expect(await screen.findByRole("option", { name: /外观85/ })).toBeVisible();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "下一页搜索结果" })).toBeNull();
  });
  it("重命名输入框按 Esc 不离开角色详情，停靠详情按 Esc 先收起再返回", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 });
    render(Page);
    await fireEvent.click(await screen.findByRole("button", { name: /^流萤/ }));
    await screen.findAllByRole("switch", { name: /启用 原有外观/ });
    await waitFor(() => expect(screen.getByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeTruthy());

    const renameButtons = screen.getAllByRole("button", { name: "重命名 原有外观" });
    await fireEvent.click(renameButtons[0]);
    const input = await screen.findByLabelText("新名字 原有外观");
    input.focus();
    await fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("新名字 原有外观")).toBeNull());
    expect(screen.getByRole("heading", { name: "流萤" })).toBeTruthy();

    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("separator", { name: "拖拽调节详情面板宽度" })).toBeNull());
    expect(screen.getByRole("heading", { name: "流萤" })).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.getByRole("button", { name: /^流萤/ })).toBeTruthy());
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
  });

  it("光锥分类以分类标题展示，空分类给出专属提示", async () => {
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click("光锥");
    await screen.findByRole("heading", { name: "光锥" });
    expect(screen.getByRole("searchbox")).toHaveAttribute("placeholder", "搜索当前分类");
    await screen.findByText("此分类暂无 Mod");
    expect(screen.queryByText("没有匹配的角色")).toBeNull();
  });

  it("Ctrl+K 打开全局搜索浮层、加载 Mod 索引并可跳转角色", async () => {
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox", { name: "全局搜索" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    await waitFor(() => expect(ipc.mock.calls.some(([cmd]) => cmd === "list_mod_index")).toBe(true));
    expect(screen.getByText("快捷操作")).toBeTruthy();

    await fireEvent.input(input, { target: { value: "流萤" } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByRole("heading", { name: "流萤" });
  });

  it("全局搜索选中 Mod 后跳转到所属角色并带入筛选词", async () => {
    const baseImpl = ipc.getMockImplementation()!;
    ipc.mockImplementation(async (cmd, args) => {
      if (cmd === "list_mod_index") {
        return [
          { id: 1, name: "原有外观", character: "Firefly", category_id: null, enabled: false, storage_kind: "managed" },
        ] as never;
      }
      return baseImpl(cmd, args);
    });
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox", { name: "全局搜索" });
    await fireEvent.input(input, { target: { value: "原有外观" } });
    await screen.findByRole("option", { name: /原有外观/ });
    await fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByRole("heading", { name: "流萤" });
    expect(await screen.findByRole("searchbox")).toHaveValue("原有外观");
  });

  it("Ctrl+K 再次按下与 Esc 都能关闭搜索浮层", async () => {
    const { container } = render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    const dialog = () => container.querySelector("dialog.lm-cmdk");
    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(dialog()).toHaveAttribute("open"));
    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => expect(dialog()).not.toHaveAttribute("open"));

    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox", { name: "全局搜索" });
    await waitFor(() => expect(dialog()).toHaveAttribute("open"));
    await fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(dialog()).not.toHaveAttribute("open"));
  });

  it("游戏运行中在工作区顶部显示常驻信息条", async () => {
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    native.events.get("game-status-changed")?.({ payload: { running: true } });
    await tick();
    expect(
      screen.getByText("可启停 Mod，并使用顶部热重载（F10）；安装、卸载、预设、迁移等操作已锁定。"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "手动热重载 F10" })).toBeTruthy();
  });

  it("未配置 Mods 目录时工作区信息条提供配置入口", async () => {
    const baseImpl = ipc.getMockImplementation()!;
    ipc.mockImplementation(async (cmd, args) => {
      if (cmd === "get_config") {
        return {
          library_root: "C:/test/Library",
          mods_dir: null,
          theme: "dark",
          character_category_name: "角色库",
        } as never;
      }
      return baseImpl(cmd, args);
    });
    render(Page);
    expect(await screen.findByText("尚未配置 3Dmigoto Mods 目录")).toBeTruthy();
    expect(screen.getByRole("button", { name: "前往配置" })).toBeTruthy();
  });

  it("从设置切换到原神后重置会话，并展示武器图鉴与武器详情", async () => {
    const baseImpl = ipc.getMockImplementation()!;
    let game: "hsr" | "genshin" = "hsr";
    const games = [
      { id: "hsr", display_name: "崩坏：星穹铁道", core_package: "SRMI", asset_key: "Honkai", process_names: ["StarRail.exe"] },
      { id: "genshin", display_name: "原神", core_package: "GIMI", asset_key: "Genshin", process_names: ["GenshinImpact.exe"] },
    ];
    const genshinCategories = [
      { id: 11, name: "武器", kind: "weapon", ord: 1, mod_count: 1 },
      { id: 12, name: "风之翼", kind: "glider", ord: 2, mod_count: 0 },
      { id: 13, name: "场景", kind: "scene", ord: 3, mod_count: 0 },
      { id: 14, name: "NPC", kind: "npc", ord: 4, mod_count: 0 },
      { id: 15, name: "其他", kind: "other", ord: 5, mod_count: 0 },
    ];
    const genshinCharacters = [
      { internal_name: "Furina", display_name: "芙宁娜", image: "Furina.png", total: 0, enabled: 0, element: "Hydro", rarity: 5 },
    ];
    const genshinWeapons = [
      { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 1, enabled: 1, weapon_type: "Polearm", rarity: 5 },
      { internal_name: "The Catch", display_name: "渔获", image: "The_Catch.png", total: 0, enabled: 0, weapon_type: "Polearm", rarity: 4 },
    ];
    const weaponMod = { ...newMod(20, "护摩之杖外观"), enabled: true, category_id: 11 };
    const cfg = (g: "hsr" | "genshin") => ({
      library_root: g === "genshin" ? "C:/test/Games/genshin/Library" : "C:/test/Library",
      mods_dir: g === "genshin" ? "C:/test/Games/genshin/Mods" : "C:/test/Mods",
      theme: "dark",
      character_category_name: g === "genshin" ? "角色" : "角色库",
      active_game: g,
      work_mode: "play",
      warn_multiple_mods: true,
    });
    ipc.mockImplementation(async (cmd, args) => {
      switch (cmd) {
        case "get_config": return cfg(game) as never;
        case "list_games": return games as never;
        case "switch_game":
          game = String((args as { game?: string } | undefined)?.game) as "hsr" | "genshin";
          return cfg(game) as never;
        case "list_passwords": return [] as never;
        case "read_log": return "" as never;
        case "get_local_asset_version": return "v1" as never;
        case "get_storage_info": return null as never;
        case "get_core_package_status": return [] as never;
        case "get_diagnostic_status": return null as never;
        case "list_categories": return game === "genshin" ? genshinCategories as never : baseImpl(cmd, args);
        case "get_characters": return game === "genshin" ? genshinCharacters as never : baseImpl(cmd, args);
        case "get_weapons": return genshinWeapons as never;
        case "list_mods": {
          const a = args as { character?: string } | undefined;
          if (game === "genshin" && a?.character === "Staff of Homa") return [weaponMod] as never;
          if (game === "genshin") return [] as never;
          return baseImpl(cmd, args);
        }
        default: return baseImpl(cmd, args);
      }
    });

    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click("设置");
    await screen.findByRole("heading", { name: "设置" });
    await fireEvent.click(screen.getByRole("tab", { name: "游戏配置" }));
    await click(/^切换游戏，当前为崩坏：星穹铁道 · SRMI 游戏核心/);
    await fireEvent.click(await screen.findByRole("menuitemradio", { name: /原神.*GIMI/ }));
    expect(await screen.findByText("切换到《原神》")).toBeTruthy();
    await click("切换游戏");
    await waitFor(() => expect(ipc).toHaveBeenCalledWith("switch_game", { game: "genshin" }));
    await waitFor(() => expect(ipc.mock.calls.some(([cmd]) => cmd === "get_weapons")).toBe(true));
    expect(await screen.findByRole("button", { name: /^切换游戏，当前为原神 · GIMI 游戏核心/ })).toBeTruthy();

    await click("返回");
    await screen.findByRole("button", { name: /^芙宁娜/ });
    expect(screen.getByText("原神", { selector: "b" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^流萤/ })).toBeNull();

    await click("武器 1 个 Mod");
    await screen.findByRole("heading", { name: "武器" });
    await waitFor(() => expect(ipc).toHaveBeenCalledWith("get_weapons", { categoryId: 11 }));
    expect(screen.getByRole("button", { name: /^护摩之杖/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^渔获/ })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /^护摩之杖/ }));
    await screen.findByRole("heading", { name: "护摩之杖" });
    expect(await screen.findByText("护摩之杖外观")).toBeTruthy();
    await waitFor(() =>
      expect(
        ipc.mock.calls.filter(
          ([cmd, args]) =>
            cmd === "get_weapons" &&
            (args as { categoryId?: number | null } | undefined)?.categoryId === 11,
        ).length,
      ).toBeGreaterThanOrEqual(2),
    );
    expect(ipc).toHaveBeenCalledWith("list_mods", { character: "Staff of Homa", categoryId: 11 });
  });

  it("收到 game-switched 事件后重置旧游戏视图并按新游戏加载", async () => {
    const baseImpl = ipc.getMockImplementation()!;
    let game: "hsr" | "genshin" = "hsr";
    const genshinCfg = {
      library_root: "C:/test/Games/genshin/Library",
      mods_dir: "C:/test/Games/genshin/Mods",
      theme: "dark",
      character_category_name: "角色",
      active_game: "genshin",
      work_mode: "play",
      warn_multiple_mods: true,
    };
    ipc.mockImplementation(async (cmd, args) => {
      switch (cmd) {
        case "get_config":
          return (game === "genshin"
            ? genshinCfg
            : { library_root: "C:/test/Library", mods_dir: "C:/test/Mods", theme: "dark", character_category_name: "角色库", active_game: "hsr" }) as never;
        case "list_categories":
          return game === "genshin"
            ? [{ id: 11, name: "武器", kind: "weapon", ord: 1, mod_count: 0 }] as never
            : baseImpl(cmd, args);
        case "get_characters":
          return game === "genshin"
            ? [{ internal_name: "Furina", display_name: "芙宁娜", image: "Furina.png", total: 0, enabled: 0, element: "Hydro", rarity: 5 }] as never
            : baseImpl(cmd, args);
        case "get_weapons":
          return [] as never;
        case "list_mods":
          return game === "genshin" ? [] as never : baseImpl(cmd, args);
        default: return baseImpl(cmd, args);
      }
    });

    render(Page);
    await fireEvent.click(await screen.findByRole("button", { name: /^流萤/ }));
    await screen.findByRole("heading", { name: "流萤" });

    game = "genshin";
    native.events.get("game-switched")?.({
      payload: { game: "genshin", display_name: "原神", config: genshinCfg },
    });
    await waitFor(() => expect(screen.getByText("原神", { selector: "b" })).toBeTruthy());
    expect(screen.queryByRole("heading", { name: "流萤" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^流萤/ })).toBeNull();
    await screen.findByRole("button", { name: /^芙宁娜/ });
    expect(screen.getByRole("button", { name: "武器" })).toBeTruthy();
  });
});
