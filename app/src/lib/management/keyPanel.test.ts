import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { api, type KeyReport, type KeyRow, type LibraryIdentity } from "$lib/api";
import Keys from "./Keys.svelte";
import { ManagementStore } from "./store.svelte";

const scope: LibraryIdentity = { game: "hsr", library_root: "X:/Library" };

function row(id: number): KeyRow {
  return {
    entry: { id, character: "Firefly", installed_at: 10, name: "Skin " + id },
    storage_kind: "managed", category_id: null, enabled: true,
    keys: [{ section: "KeySwap", key: "Q", formatted_key: "Q", back: null, formatted_back: null,
      key_type: null, comment: null, variable: null, steps: null }],
  };
}

function view(rows: KeyRow[], seed: number[] = []) {
  const store = new ManagementStore();
  store.seed = seed;
  const report: KeyReport = { rows, checked: rows.length, partial: 0, truncated: false };
  const scan = vi.spyOn(api, "scanLibraryKeys").mockResolvedValue(report);
  const instance = render(Keys, { props: { store, scope, names: new Map(), onlocate: vi.fn() } });
  return { ...instance, scan, store };
}

afterEach(() => vi.restoreAllMocks());

it("详情中的按键被移除时，重新读取不会悄悄切回其他 Mod", async () => {
  const { scan } = view([row(1), row(2)], [1]);
  await screen.findByText("Skin 1", { selector: ".key-mod .mg-cut" });
  expect(screen.queryByText("Skin 2")).toBeNull();
  scan.mockResolvedValueOnce({ rows: [row(2)], checked: 2, partial: 1, truncated: false });
  await fireEvent.click(screen.getByRole("button", { name: "重新读取按键" }));
  await screen.findByText("本次未读到此 Mod 的按键");
  expect(screen.queryByText("Skin 2")).toBeNull();
  await fireEvent.click(screen.getByRole("button", { name: "查看全部 Mod 的按键" }));
  expect(screen.getByText("Skin 2")).toBeInTheDocument();
  expect(screen.getByRole("searchbox")).toHaveFocus();
});

it("从第 81 个绑定查看占用，返回后保留滚动位置并聚焦重建的按钮", async () => {
  const { container } = view(Array.from({ length: 81 }, (_, i) => row(i + 1)));
  await fireEvent.click(await screen.findByText("显示更多"));
  const panel = container.querySelector<HTMLElement>(".mg-scroll")!;
  const last = () => panel.querySelector<HTMLButtonElement>('[data-key-anchor="81-0-key"]');
  panel.scrollTop = 2100;
  await fireEvent.click(last()!);
  expect(last()).toBeNull();
  expect(panel.scrollTop).toBe(0);
  await fireEvent.click(screen.getByLabelText("返回上次按键筛选"));
  await waitFor(() => expect(last()).toHaveFocus());
  expect(panel.scrollTop).toBe(2100);
});

it("仅有回退键时使用单独标识保存别名，写入失败不关闭编辑器", async () => {
  const mod = row(1);
  mod.keys[0] = { ...mod.keys[0], key: "", formatted_key: "", back: "XB_LEFT_SHOULDER",
    formatted_back: "XB_LEFT_SHOULDER", alias_key: "back:XB_LEFT_SHOULDER" };
  const save = vi.spyOn(api, "editKeyAlias").mockRejectedValueOnce("请重新读取").mockResolvedValue(undefined);
  view([mod]);
  const edit = await screen.findByLabelText("管理按键 Skin 1 KeySwap · 回退 手柄 LB");
  await fireEvent.click(edit);
  const alias = screen.getByLabelText("按键别名");
  await fireEvent.input(alias, { target: { value: "  上一套  " } });
  await fireEvent.click(screen.getByText("保存别名"));
  expect(await screen.findByRole("alert")).toHaveTextContent("请重新读取");
  expect(alias).toHaveValue("  上一套  ");
  await fireEvent.click(screen.getByText("保存别名"));
  expect(save).toHaveBeenLastCalledWith(scope, mod.entry, {
    section: "KeySwap", key: "back:XB_LEFT_SHOULDER", alias: "上一套",
  });
  expect(await screen.findByText("上一套")).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
});
