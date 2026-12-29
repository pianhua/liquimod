import { describe, expect, it } from "vitest";
import type { KeyReport, KeyRow, QuickIndex } from "$lib/api";
import { chordId, displayChord, keyHits, keyMatcher } from "./keys";
import { filtered, quickRows } from "$lib/desktop/rows";

function source(id: number, enabled: boolean, key: string, back: string | null): KeyRow {
  return {
    entry: { id, name: "Mod " + id, character: "Firefly", installed_at: 123 },
    enabled, category_id: null, storage_kind: "managed",
    keys: [{ key, section: "KeySwap", formatted_key: key, back, formatted_back: back, alias: "帽子",
      key_type: null, variable: "$a", comment: null, steps: null }],
  };
}

describe("按键管理", () => {
  it("带加号的搜索匹配整组按键，支持方向键文字和修饰键换序", () => {
    const rows = [source(1, true, "Ctrl + Shift + ↑", "Ctrl + F"), source(2, true, "Ctrl + ↑", "Shift + F")];
    const all = keyHits({ rows, checked: 2, partial: 0, truncated: false }, new Map([["Firefly", "流萤"]]));
    for (const query of ["流萤 Shift+Ctrl+Up", "上 + Ctrl + Shift", "VK_SHIFT＋VK_UP＋VK_CONTROL", "帽子 ctrl+f"]) {
      expect(all.filter(keyMatcher(query)).map((h) => h.row.entry.id)).toEqual([1]);
    }
    expect(all.filter(keyMatcher("Ctrl+Shift+F"))).toHaveLength(0);
    expect(all.filter(keyMatcher("shift f"))).toHaveLength(2);
    expect(chordId("Ctrl + +")).toBe(chordId("Ctrl++"));
    expect(chordId("Ctrl++")).not.toBe(chordId("Ctrl"));
    expect(chordId("Ctrl + Num 0")).toBe(chordId("Numpad0+control"));
  });

  it("手柄按键保留设备编号，支持原文、缩写和组合键，未知名称不折叠", () => {
    const rows = [source(1, true, "Ctrl + XB_RIGHT_SHOULDER", "XB_DPAD_UP"),
      source(2, true, "XB2_RIGHT_SHOULDER", "XB2_DPAD_UP"), source(3, true, "↑", "XB_RIGHT_SHOULDER + Ctrl")];
    const all = keyHits({ rows, checked: 3, partial: 0, truncated: false }, new Map());
    expect(all[0].forward).toBe("Ctrl + 手柄 RB");
    expect(all[0].back).toBe("手柄 ↑");
    expect(displayChord("XB_CUSTOM")).toBe("XB_CUSTOM");
    expect(displayChord("XB2_LEFT_TRIGGER")).toBe("手柄2 LT");
    expect(chordId("XB2_RIGHT_SHOULDER")).not.toBe(chordId("XB_RIGHT_SHOULDER"));
    expect(chordId("XB_DPAD_UP")).not.toBe(chordId("↑"));
    for (const term of ["Ctrl+手柄 RB", "XB_RIGHT_SHOULDER+CTRL", "手柄 RB + Ctrl"]) {
      expect(all.filter(keyMatcher(term)).map((h) => h.row.entry.id)).toEqual([1, 3]);
    }
    expect(all.filter(keyMatcher("手柄2 RB")).map((h) => h.row.entry.id)).toEqual([2]);
    expect(all.filter(keyMatcher("手柄 ↑")).map((h) => h.row.entry.id)).toEqual([1]);
    expect(all[0].statusFor(chordId("手柄 RB + Ctrl"))).toEqual({ count: 2, active: true });
  });

  it("主键和回退键分别统计占用，同键筛选只看跨 Mod 的实际启用情况", () => {
    const rows = [source(1, true, "Q", "Shift + E"), source(2, false, "Q", null),
      source(3, true, "E + Shift", null), source(4, true, "", "Q + Ctrl")];
    rows[2].keys.push(...rows[2].keys);
    const hits = keyHits({ rows, checked: 4, partial: 0, truncated: false }, new Map());
    const first = hits.find((h) => h.row.entry.id === 1)!;
    expect(first.statusFor(chordId("Q"))).toEqual({ count: 2, active: false });
    expect(first.statusFor(chordId("Shift+E"))).toEqual({ count: 2, active: true });
    expect(first.others().map((r) => r.entry.id)).toEqual([3, 2]);
    expect(hits.filter(keyMatcher("ctrl+q"))).toHaveLength(1);
  });

  it("可检索 12,000 条重复组合键，按 Mod 去重统计", () => {
    const rows = Array.from({ length: 4000 }, (_, i) => source(i, i % 2 === 0, "Ctrl + Q", "F"));
    for (const row of rows) row.keys = Array(3).fill(row.keys[0]);
    const hits = keyHits({ rows, checked: 4000, partial: 0, truncated: false }, new Map());
    expect(hits.filter(keyMatcher("Q+Ctrl"))).toHaveLength(12000);
    expect(hits[0].statusFor(chordId("Ctrl + Q"))).toEqual({ count: 4000, active: true });
    expect(hits.filter((h) => h.active)).toHaveLength(6000);
  });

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
