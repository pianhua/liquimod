import { describe, expect, it } from "vitest";
import { groupNameError, versionSuggestions } from "./groups";
import type { ModIndexDto } from "$lib/api";

function m(id: number, name: string, character = "A"): ModIndexDto {
  return { id, name, character, category_id: null, enabled: false, storage_kind: "managed" };
}

describe("合集建议", () => {
  it("仅匹配同一角色同名版本，保留名称里的普通数字和不同系列", () => {
    const mods = [m(1, "花火 v1"), m(2, "花火 2.0"), m(3, "花火 [v3.1]"), m(4, "花火 v1", "B"),
      m(5, "春 2025"), m(6, "春 2026"), m(7, "节日限定"), m(8, "节日限定 第2版")];
    expect(versionSuggestions(mods, [])).toEqual([{ title: "花火", ids: [1, 2, 3] }, { title: "节日限定", ids: [7, 8] }]);
    const groups = [{ id: 9, character: "", name: "系列", mod_ids: [1, 2, 7] }];
    expect(versionSuggestions(mods, groups)).toEqual([]);
  });
  it("名称按所属范围去重，允许重命名原组", () => {
    const g = { id: 7, name: "Skin", character: "A", mod_ids: [1] };
    expect(groupNameError("skin ", null, "A", [g])).toBeTruthy();
    expect(groupNameError("skin", null, "B", [g])).toBe("");
    expect(groupNameError("skin", g, "A", [g])).toBe("");
  });
});
