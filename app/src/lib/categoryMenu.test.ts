import { describe, expect, it, vi } from "vitest";
import type { CategoryDto } from "$lib/api";
import {
  LOCKED_REASON,
  buildCategoryMenuItems,
  canMoveCategory,
  dropCategoryFromView,
  renameCategoryInView,
  viewUsesCategory,
} from "./categoryMenu";

const cats: CategoryDto[] = [
  { id: 1, name: "光锥", ord: 1, kind: "lightcone", mod_count: 0 },
  { id: 5, name: "其他", ord: 5, kind: "other", mod_count: 0 },
  { id: 9, name: "武器", ord: 6, kind: null, mod_count: 3 },
  { id: 10, name: "特效", ord: 7, kind: null, mod_count: 1 },
  { id: 11, name: "语音", ord: 8, kind: null, mod_count: 0 },
];

const target = cats[2];

function items(over: Partial<Parameters<typeof buildCategoryMenuItems>[0]> = {}) {
  return buildCategoryMenuItems({
    category: target,
    categories: cats,
    locked: false,
    onRename: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    ...over,
  });
}

describe("canMoveCategory", () => {
  it("相邻项同为自定义分类时允许移动", () => {
    expect(canMoveCategory(cats, 10, -1)).toBe(true);
    expect(canMoveCategory(cats, 10, 1)).toBe(true);
  });

  it("相邻项是固定分类时不允许移动", () => {
    expect(canMoveCategory(cats, 9, -1)).toBe(false);
  });

  it("首尾越界时不允许移动", () => {
    expect(canMoveCategory(cats, 9, 1)).toBe(true);
    expect(canMoveCategory(cats, 11, 1)).toBe(false);
  });

  it("固定分类本身不允许移动", () => {
    expect(canMoveCategory(cats, 1, 1)).toBe(false);
  });

  it("未知分类返回 false", () => {
    expect(canMoveCategory(cats, 999, 1)).toBe(false);
  });
});

describe("buildCategoryMenuItems", () => {
  it("提供重命名、上移、下移和删除四项", () => {
    const list = items();
    expect(list.filter((i) => !i.divider).map((i) => i.label)).toEqual([
      "重命名…",
      "上移",
      "下移",
      "删除分类…",
    ]);
    expect(list.at(-1)?.danger).toBe(true);
  });

  it("运行态全部禁用并给出原因", () => {
    const list = items({ locked: true });
    const real = list.filter((i) => !i.divider);
    expect(real.every((i) => i.disabled)).toBe(true);
    expect(real.every((i) => i.reason === LOCKED_REASON)).toBe(true);
  });

  it("首个自定义分类不能上移", () => {
    const list = items();
    expect(list.find((i) => i.id === "up")?.disabled).toBe(true);
    expect(list.find((i) => i.id === "down")?.disabled).toBe(false);
  });

  it("回调按预期触发", () => {
    const onRename = vi.fn();
    const onMove = vi.fn();
    const onDelete = vi.fn();
    const list = items({ onRename, onMove, onDelete });
    list.find((i) => i.id === "rename")?.action?.();
    list.find((i) => i.id === "down")?.action?.();
    list.find((i) => i.id === "delete")?.action?.();
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});

describe("视图与分类的关系", () => {
  it("识别指向分类的视图", () => {
    expect(viewUsesCategory({ kind: "type", id: 9, name: "武器" }, 9)).toBe(true);
    expect(
      viewUsesCategory(
        { kind: "character", name: "A", display: "A", categoryId: 9, categoryName: "武器" },
        9,
      ),
    ).toBe(true);
    expect(
      viewUsesCategory(
        { kind: "weapon", name: "Verdict", display: "裁断", categoryId: 9, categoryName: "武器" },
        9,
      ),
    ).toBe(true);
    expect(viewUsesCategory({ kind: "home" }, 9)).toBe(false);
    expect(viewUsesCategory({ kind: "favorites" }, 9)).toBe(false);
  });

  it("改名同步分类视图与角色视图的名称", () => {
    expect(renameCategoryInView({ kind: "type", id: 9, name: "武器" }, 9, "兵器")).toEqual({
      kind: "type",
      id: 9,
      name: "兵器",
    });
    expect(
      renameCategoryInView(
        { kind: "character", name: "A", display: "A", categoryId: 9, categoryName: "武器" },
        9,
        "兵器",
      ),
    ).toEqual({
      kind: "character",
      name: "A",
      display: "A",
      categoryId: 9,
      categoryName: "兵器",
    });
    expect(
      renameCategoryInView(
        { kind: "weapon", name: "Verdict", display: "裁断", categoryId: 9, categoryName: "武器" },
        9,
        "兵器",
      ),
    ).toEqual({ kind: "weapon", name: "Verdict", display: "裁断", categoryId: 9, categoryName: "兵器" });
    const home = { kind: "home" } as const;
    expect(renameCategoryInView(home, 9, "兵器")).toBe(home);
  });

  it("删除后指向它的视图回退到首页", () => {
    expect(dropCategoryFromView({ kind: "type", id: 9, name: "武器" }, 9)).toEqual({ kind: "home" });
    expect(
      dropCategoryFromView(
        { kind: "character", name: "A", display: "A", categoryId: 9, categoryName: "武器" },
        9,
      ),
    ).toEqual({ kind: "home" });
    expect(
      dropCategoryFromView(
        { kind: "weapon", name: "Verdict", display: "裁断", categoryId: 9, categoryName: "武器" },
        9,
      ),
    ).toEqual({ kind: "home" });
    const other = { kind: "type", id: 10, name: "特效" } as const;
    expect(dropCategoryFromView(other, 9)).toBe(other);
  });
});
