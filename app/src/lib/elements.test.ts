import { describe, expect, it } from "vitest";
import { ELEMENTS, GENSHIN_ELEMENTS, elementLabel, elementsForGame, weaponTypeLabel } from "./elements";

describe("元素与武器类型", () => {
  it("按游戏切换元素筛选并保留 HSR 默认", () => {
    expect(elementsForGame(undefined)).toBe(ELEMENTS);
    expect(elementsForGame("hsr")).toBe(ELEMENTS);
    expect(elementsForGame("genshin")).toBe(GENSHIN_ELEMENTS);
    expect(GENSHIN_ELEMENTS.map((e) => e.label)).toEqual(["全部", "火", "水", "风", "雷", "草", "冰", "岩"]);
    expect(ELEMENTS.map((e) => e.id)).toContain("Quantum");
  });

  it("元素中文名同时识别两套元素", () => {
    expect(elementLabel("Fire")).toBe("火");
    expect(elementLabel("Pyro")).toBe("火");
    expect(elementLabel("Geo")).toBe("岩");
    expect(elementLabel("Quantum")).toBe("量子");
    expect(elementLabel(null)).toBe("");
    expect(elementLabel("Unknown")).toBe("Unknown");
  });

  it("武器类型中文映射", () => {
    expect(weaponTypeLabel("Sword")).toBe("单手剑");
    expect(weaponTypeLabel("Claymore")).toBe("双手剑");
    expect(weaponTypeLabel("Polearm")).toBe("长柄武器");
    expect(weaponTypeLabel("Catalyst")).toBe("法器");
    expect(weaponTypeLabel("Bow")).toBe("弓");
    expect(weaponTypeLabel(null)).toBe("");
  });
});
