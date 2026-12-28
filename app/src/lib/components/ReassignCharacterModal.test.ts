import { render, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ReassignCharacterModal from "./ReassignCharacterModal.svelte";
import { invoke } from "@tauri-apps/api/core";
import type { CharacterSummary, ModDto } from "$lib/api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const mockedInvoke = vi.mocked(invoke);

const mod: ModDto = {
  id: 1,
  name: "Kafka Dress",
  enabled: false,
  installed_at: 1000,
  thumb: null,
  size_bytes: 1024,
  file_count: 10,
  path: "C:/mock/KafkaDress",
  category_id: null,
  note: null,
  cover_image: null,
};

const characters: CharacterSummary[] = [
  {
    internal_name: "Kafka",
    display_name: "卡芙卡",
    total: 3,
    enabled: 1,
    image: "Kafka.png",
  },
  {
    internal_name: "Acheron",
    display_name: "黄泉",
    total: 5,
    enabled: 2,
    image: "Acheron.png",
  },
  {
    internal_name: "Others",
    display_name: "其他",
    total: 2,
    enabled: 0,
    image: null,
  },
];

function setup(over = {}) {
  const props = {
    mod,
    currentCharacter: "Others",
    characters,
    onClose: vi.fn(),
    onReassigned: vi.fn(),
    ...over,
  };
  render(ReassignCharacterModal, { props });
  return props;
}

beforeEach(() => {
  mockedInvoke.mockReset();
  (window as any).__TAURI_INTERNALS__ = {};
});

describe("ReassignCharacterModal", () => {
  it("正确渲染标题和角色列表", () => {
    setup();
    screen.getByText("重新分配角色");
    screen.getByText("卡芙卡");
    screen.getByText("黄泉");
  });

  it("支持搜索过滤角色", async () => {
    setup();
    const input = screen.getByPlaceholderText(/搜索角色/);
    await fireEvent.input(input, { target: { value: "黄泉" } });

    expect(screen.queryByText("卡芙卡")).toBeNull();
    screen.getByText("黄泉");
  });

  it("当输入不存在的角色名时显示新建提示", async () => {
    setup();
    const input = screen.getByPlaceholderText(/搜索角色/);
    await fireEvent.input(input, { target: { value: "Castorice" } });

    screen.getByText("新建角色「Castorice」");
  });

  it("当前归属角色不可选，确认按钮在未选中时禁用", () => {
    setup({ currentCharacter: "Kafka" });
    const current = screen.getByRole("button", { name: /卡芙卡/ });
    expect(current.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("当前归属")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "确认迁移" });
    expect(confirm.hasAttribute("disabled")).toBe(true);
  });

  it("选择目标角色并确认后调用 reassignMod 与应用回调", async () => {
    mockedInvoke.mockResolvedValue(undefined);
    const p = setup();
    await fireEvent.click(screen.getByRole("button", { name: /黄泉/ }));
    const confirm = screen.getByRole("button", { name: "确认迁移" });
    expect(confirm.hasAttribute("disabled")).toBe(false);
    await fireEvent.click(confirm);
    await waitFor(() =>
      expect(mockedInvoke).toHaveBeenCalledWith("reassign_mod", { id: 1, targetCharacter: "Acheron" }),
    );
    expect(p.onReassigned).toHaveBeenCalledWith("Acheron");
    expect(p.onClose).toHaveBeenCalled();
  });

  it("新建角色名称可直接确认迁移", async () => {
    mockedInvoke.mockResolvedValue(undefined);
    const p = setup();
    const input = screen.getByPlaceholderText(/搜索角色/);
    await fireEvent.input(input, { target: { value: "Castorice" } });
    await fireEvent.click(screen.getByRole("button", { name: /新建角色/ }));
    await fireEvent.click(screen.getByRole("button", { name: "确认迁移" }));
    await waitFor(() =>
      expect(mockedInvoke).toHaveBeenCalledWith("reassign_mod", { id: 1, targetCharacter: "Castorice" }),
    );
    expect(p.onReassigned).toHaveBeenCalledWith("Castorice");
  });

  it("输入法选词时回车不会提交迁移", async () => {
    const { onReassigned, onClose } = setup();
    const input = screen.getByRole("textbox", { name: "搜索角色" });
    await fireEvent.input(input, { target: { value: "正在输入" } });
    await fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(mockedInvoke.mock.calls.some(([cmd]) => cmd === "reassign_mod")).toBe(false);
    expect(onReassigned).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
