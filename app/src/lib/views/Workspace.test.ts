import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { invoke } from "@tauri-apps/api/core";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "../../routes/+page.svelte";
import type { ModDto } from "$lib/api";
import { installJobs } from "$lib/install.svelte";

type Drop = { type: "enter" | "drop" | "over" | "leave"; paths?: string[] };
const native = vi.hoisted(() => ({
  events: new Map<string, (event: { payload: unknown }) => void>(),
  drop: undefined as ((event: { payload: Drop }) => void) | undefined,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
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
    await click("道具");
    await screen.findByText("当前选中的分类内容");
    finishFirst([newMod(1, "过期的分类内容")]);
    await tick();
    await waitFor(() => expect(screen.getByText("当前选中的分类内容")).toBeInTheDocument());
    expect(screen.queryByText("过期的分类内容")).toBeNull();
  });

  it("游戏运行时拦下拖放，退出后安装会刷新当前角色详情", async () => {
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click(/^流萤/);
    await screen.findByRole("switch", { name: /启用 原有外观/ });
    await waitFor(() => expect(native.drop).toBeDefined());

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

  it("重命名输入框按 Esc 不离开角色详情，停靠详情按 Esc 先收起再返回", async () => {
    localStorage.setItem("liquimod_character_detail_view_mode", "list");
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1280 });
    render(Page);
    await screen.findByRole("button", { name: /^流萤/ });
    await click(/^流萤/);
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
});
