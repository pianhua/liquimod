import { describe, expect, it } from "vitest";
import type { ModDto, ModTag } from "./api";
import { emptyConditions, indexTags, tagCounts, tagNameError, type ModConditions } from "./tags";
import { filterMods } from "./view";

const tags: ModTag[] = [
  { id: 10, name: "常用", mod_ids: [1, 2, 8] },
  { id: 20, name: "Fx", mod_ids: [1, 3] },
  { id: 30, name: "备用", mod_ids: [] },
];
const byMod = indexTags(tags);
const mods: ModDto[] = [1, 2, 3, 4].map((id) => ({
  id, name: "Mod " + id, enabled: id % 2 === 1, installed_at: 0, category_id: null, path: "", note: null,
  thumb: null, cover_image: null, size_bytes: 0, file_count: 0, is_favorite: id <= 2,
  ...(id === 2 ? { storage_kind: "external", source_available: false } : {}),
}));

describe("标签与组合筛选", () => {
  function ids(where: Partial<ModConditions>, query = "", enabled: "all" | "on" | "off" = "all") {
    return filterMods(mods, query, enabled, { ...emptyConditions(), ...where }, byMod).map((m) => m.id);
  }

  it("仅在当前视图计数，标签可共存，也可为空", () => {
    const { counts, untagged } = tagCounts(mods, byMod);
    expect(untagged).toBe(1);
    expect([...counts.entries()]).toEqual([[10, 2], [20, 2]]);
    expect(byMod.get(1)).toEqual(tags.slice(0, 2));
    expect(ids({ untagged: true })).toEqual([4]);
    expect(ids({ tagIds: [30] })).toEqual([]);
  });

  it("在标签之间使用全部或任一，跨维度始终取交集", () => {
    const tagIds = [10, 20];
    expect(ids({ tagIds })).toEqual([1]);
    expect(ids({ match: "any", tagIds })).toEqual([1, 2, 3]);
    expect(ids({ match: "any", tagIds: [] })).toEqual([1, 2, 3, 4]);
    expect(ids({ match: "any", tagIds, source: "managed" }, " fX ", "on")).toEqual([1, 3]);
    expect(ids({ tagIds, favorite: true }, "mod", "off")).toEqual([]);
    expect(ids({ favorite: true, source: "external" }, "常用", "off")).toEqual([2]);
    expect(ids({ source: "managed" }, "mod 4")).toEqual([4]);
  });

  it("名称校验按 Unicode 字符数计，忽略大小写及首尾空白", () => {
    expect(tagNameError("  fX ", ["Fx"])).toContain("已存在");
    expect(tagNameError(" \t", [])).not.toBe("");
    expect(tagNameError("A\nB", [])).not.toBe("");
    expect(tagNameError("🌷".repeat(24), [])).toBe("");
    expect(tagNameError("🌷".repeat(25), [])).toContain("24");
  });
});
