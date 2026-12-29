import { describe, expect, it } from "vitest";
import { parsePlan, resolvePlan } from "./plans";
import type { ModIndexDto } from "$lib/api";

const source = { character: "A", name: "Dress" };
const doc = { format: "liquimod.preset", version: 1, game: "hsr", name: "收藏", note: "备注", mods: [source] };
function mod(id: number, character = "A", name = "Dress"): ModIndexDto {
  return { id, character, name, storage_kind: "managed", category_id: null, enabled: false };
}

describe("预设文件", () => {
  it("只接受已知格式和对应游戏，不沿用外来的编号或路径", () => {
    const data = parsePlan("\uFEFF" + JSON.stringify({ ...doc, mods: [{ ...source, id: 3, path: "D:/mod" }] }), "hsr");
    expect(data.mods).toEqual([source]);
    expect(resolvePlan(data.mods, [mod(3, "B"), mod(51)]).map((m) => m.match)).toEqual([51]);
    expect(() => parsePlan(JSON.stringify(doc), "genshin")).toThrow("其他游戏");
    for (const mods of [null, {}, [{}], [{ name: "bad", character: "\0" }], Array(10_001).fill(source)]) {
      expect(() => parsePlan(JSON.stringify({ ...doc, mods }), "hsr")).toThrow();
    }
    expect(() => parsePlan("[]", "hsr")).toThrow();
    expect(() => parsePlan("bad", "hsr")).toThrow();
  });
  it("重复、缺失和多义匹配需要逐项核对", () => {
    expect(resolvePlan([source], [mod(1), mod(2, "A", "DRESS")])[0].match).toBeNull();
    expect(resolvePlan([source], [mod(2, "B")])[0].reason).toBe("角色不同");
    expect(resolvePlan([source, source], [mod(8)]).map((m) => m.match)).toEqual([8, null]);
    expect(resolvePlan([source], [])[0].reason).toBe("未找到");
  });
});
