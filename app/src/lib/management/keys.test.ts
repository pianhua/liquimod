import { describe, expect, it } from "vitest";
import type { KeyReport, KeyRow, QuickIndex } from "$lib/api";
import { keyHits } from "./keys";
import { filtered, quickRows } from "$lib/desktop/rows";

function source(id: number, enabled: boolean, key: string, back: string | null): KeyRow {
  return {
    entry: { id, name: "Mod " + id, character: "Firefly", installed_at: 123 },
    enabled,
    keys: [{ key, section: "KeySwap", formatted_key: key, back, formatted_back: back, alias: "帽子",
      key_type: null, variable: "$a", comment: null, steps: null }],
  };
}

describe("按键管理", () => {
  it("比较回退和主键，忽略大小写和修饰键位置，停用时只标同键", () => {
    const rows = [source(1, true, "Q", "CTRL + SHIFT + A"), source(2, false, "Shift + Ctrl + A", null)];
    const report: KeyReport = { checked: 2, rows, partial: 0, truncated: false };
    const names = new Map([["Firefly", "流萤"]]);
    const hits = keyHits(report, names);
    expect(hits.every((h) => h.shared && !h.active)).toBe(true);
    expect(hits[0].others()).toEqual([rows[1]]);
    expect(hits[1].text).toContain("流萤");
    expect(hits[1].text).toContain("帽子");
    rows[1].enabled = true;
    expect(keyHits(report, names).every((h) => h.active)).toBe(true);
  });
  it("同一个 Mod 的重复绑定不误报跨 Mod 占用", () => {
    const a = source(1, true, "R", "R");
    a.keys.push(...a.keys);
    const hits = keyHits({ rows: [a, source(2, true, "T", null)], checked: 2, partial: 0, truncated: false }, new Map());
    expect(hits.every((h) => !h.shared && !h.active)).toBe(true);
  });
});

it("小窗按标签和中英文名筛选，统计包含被隐藏的启用项，启停不改变列表顺序", () => {
  const mods = [10, 2, 3].map((id) => ({ ...source(id, true, "A", null).entry, enabled: id !== 3,
    label: "流萤", is_favorite: id === 3, source_available: true }));
  const index: QuickIndex = { game: "hsr", library_root: "X", display_name: "星铁", theme: "dark", running: false,
    warn_multiple: true, configured: true, mods, tags: [{ id: 2, name: "时装", mod_ids: [2, 3] }] };
  const rows = quickRows(index);
  expect(filtered(rows, "已启用", "firefly 时装 流萤").map((r) => r.mod.id)).toEqual([2]);
  expect(filtered(rows, "收藏", "时装")[0]).toMatchObject({ mod: { id: 3 }, count: 2 });
  expect(rows.map((r) => r.mod.id)).toEqual([2, 3, 10]);
  index.mods[0].enabled = false;
  expect(quickRows(index).map((r) => r.mod.id)).toEqual([2, 3, 10]);
});
