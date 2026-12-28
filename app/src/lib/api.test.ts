import { describe, expect, it, vi } from "vitest";
import {
  api,
  clearCharacterImageCache,
  filterCharacters,
  filterWeapons,
  getCachedCharacterImage,
  portraitUrl,
  resolveCharacterImage,
  sortWeapons,
  type CharacterSummary,
  type WeaponSummary,
} from "./api";

const list: CharacterSummary[] = [
  { internal_name: "Acheron", display_name: "Acheron", image: "acheron.png", total: 2, enabled: 1 },
  { internal_name: "Firefly", display_name: "Firefly", image: "firefly.png", total: 0, enabled: 0 },
];

describe("filterCharacters", () => {
  it("空查询返回全部", () => {
    expect(filterCharacters(list, "  ")).toHaveLength(2);
  });
  it("按显示名或内部名过滤（不区分大小写）", () => {
    expect(filterCharacters(list, "fire").map((c) => c.internal_name)).toEqual(["Firefly"]);
    expect(filterCharacters(list, "ACHERON")).toHaveLength(1);
  });
  it("无匹配返回空", () => {
    expect(filterCharacters(list, "zzz")).toEqual([]);
  });
});

const weapons: WeaponSummary[] = [
  { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 2, enabled: 1, weapon_type: "Polearm", rarity: 5 },
  { internal_name: "The Catch", display_name: "「渔获」", image: "The_Catch.png", total: 1, enabled: 1, weapon_type: "Polearm", rarity: 4 },
  { internal_name: "Verdict", display_name: "裁断", image: "Verdict.webp", total: 0, enabled: 0, weapon_type: "Claymore", rarity: 5 },
];

describe("portraitUrl", () => {
  it("拼接 HSR images 路径", () => {
    expect(portraitUrl("acheron.png")).toBe("/hsr/images/acheron.png");
  });

  it("拼接原神角色与武器 images 路径", () => {
    expect(portraitUrl("Albedo.png", "genshin")).toBe("/genshin/images/characters/Albedo.png");
    expect(portraitUrl("Staff_of_Homa.png", "Genshin", "weapon")).toBe(
      "/genshin/images/weapons/Staff_of_Homa.png",
    );
  });
});

describe("resolveCharacterImage", () => {
  it("同一图鉴只读一次，清理前的结果不能覆盖新请求", async () => {
    clearCharacterImageCache();
    let resolveOld!: (url: string) => void;
    const reader = vi.spyOn(api, "getCharacterImageData")
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce("new");
    try {
      const old = resolveCharacterImage("hero.png", "Honkai");
      const shared = resolveCharacterImage("hero.png", "hsr");
      expect(reader).toHaveBeenCalledTimes(1);
      clearCharacterImageCache();
      expect(await resolveCharacterImage("hero.png")).toBe("new");
      resolveOld("old");
      expect(await Promise.all([old, shared])).toEqual(["old", "old"]);
      expect(getCachedCharacterImage("hero.png")).toBe("new");
      expect(reader).toHaveBeenCalledTimes(2);
    } finally {
      reader.mockRestore();
      clearCharacterImageCache();
    }
  });

  it("无图片名返回对应游戏兜底地址", async () => {
    expect(await resolveCharacterImage("", "Honkai")).toBe("/hsr/images/Others.png");
    expect(await resolveCharacterImage("", "Genshin", "weapon")).toBe("");
  });

  it("按游戏与类型分别缓存并支持清空", async () => {
    clearCharacterImageCache();
    const src = await resolveCharacterImage("Albedo.png", "Genshin", "character");
    expect(src).toBe("/genshin/images/characters/Albedo.png");
    expect(getCachedCharacterImage("Albedo.png", "Honkai")).toBeNull();
    expect(getCachedCharacterImage("Albedo.png", "Genshin")).toBe(src);
    clearCharacterImageCache();
    expect(getCachedCharacterImage("Albedo.png", "Genshin")).toBeNull();
  });
});

describe("filterWeapons", () => {
  it("按名称、内部名与类型过滤", () => {
    expect(filterWeapons(weapons, "护摩").map((w) => w.internal_name)).toEqual(["Staff of Homa"]);
    expect(filterWeapons(weapons, "catch").map((w) => w.internal_name)).toEqual(["The Catch"]);
    expect(filterWeapons(weapons, "长柄").map((w) => w.internal_name)).toEqual([
      "Staff of Homa",
      "The Catch",
    ]);
    expect(filterWeapons(weapons, "", "Claymore").map((w) => w.internal_name)).toEqual(["Verdict"]);
    expect(filterWeapons(weapons, "", "all")).toHaveLength(3);
  });
});

describe("sortWeapons", () => {
  it("默认顺序、名称、Mod 数与稀有度排序", () => {
    expect(sortWeapons(weapons, "default").map((w) => w.internal_name)).toEqual([
      "Staff of Homa",
      "The Catch",
      "Verdict",
    ]);
    expect(sortWeapons(weapons, "mods").map((w) => w.internal_name)).toEqual([
      "Staff of Homa",
      "The Catch",
      "Verdict",
    ]);
    expect(sortWeapons(weapons, "rarity").map((w) => w.internal_name)).toEqual([
      "Staff of Homa",
      "Verdict",
      "The Catch",
    ]);
    expect(sortWeapons(weapons, "name").map((w) => w.display_name)).toEqual(
      [...weapons]
        .sort((a, b) => a.display_name.localeCompare(b.display_name, "zh-CN"))
        .map((w) => w.display_name),
    );
  });
});
