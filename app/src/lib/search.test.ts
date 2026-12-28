import { describe, expect, it, vi } from "vitest";
import type { CategoryDto, CharacterSummary, ModIndexDto, WeaponSummary } from "./api";
import { buildSearchResults, searchHeading, type SearchAction } from "./search";

const characters: CharacterSummary[] = [
  { internal_name: "Firefly", display_name: "流萤", image: null, total: 2, enabled: 1, keys: ["liuying"], is_favorite: true },
  { internal_name: "Acheron", display_name: "黄泉", image: null, total: 0, enabled: 0, keys: ["huangquan"] },
];

const categories: CategoryDto[] = [
  { id: 1, name: "光锥", ord: 1, kind: "lightcone", mod_count: 2 },
  { id: 9, name: "武器", ord: 2, kind: "weapon", mod_count: 1 },
];

const weapons: WeaponSummary[] = [
  { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 0, enabled: 0, weapon_type: "Polearm", rarity: 5 },
  { internal_name: "Verdict", display_name: "裁断", image: "Verdict.webp", total: 1, enabled: 1, weapon_type: "Claymore", rarity: 5 },
];

const mods: ModIndexDto[] = [
  { id: 10, name: "夏日外观", character: "Firefly", category_id: null, enabled: true, storage_kind: "managed" },
  { id: 11, name: "场景天幕", character: "Firefly", category_id: 9, enabled: false, storage_kind: "external" },
];

const openSettings = vi.fn();
const actions: SearchAction[] = [
  { id: "settings", label: "打开设置", detail: "外观与配置", meta: "页面", keywords: "配置 主题", icon: "settings", run: openSettings },
  { id: "home", label: "返回角色库", detail: "查看全部角色", meta: "页面", icon: "home", run: () => {} },
];

function build(over: Partial<Parameters<typeof buildSearchResults>[0]> = {}) {
  return buildSearchResults({
    query: "",
    scope: "all",
    characters,
    categories,
    mods,
    actions,
    ...over,
  });
}

describe("buildSearchResults", () => {
  it("空查询在全部范围显示快捷操作", () => {
    expect(build().map((r) => r.title)).toEqual(["打开设置", "返回角色库"]);
    expect(searchHeading("all", "")).toBe("快捷操作");
    expect(searchHeading("mod", "  ")).toBe("全部 Mod");
    expect(searchHeading("all", "流")).toBe("搜索结果");
  });

  it("匹配角色显示名、内部名与拼音", () => {
    const byPinyin = build({ query: "liuying" });
    expect(byPinyin[0].title).toBe("流萤");
    expect(byPinyin[0].activation).toEqual({
      kind: "navigate",
      view: { kind: "character", name: "Firefly", display: "流萤" },
    });
    expect(build({ query: "fire" })[0].title).toBe("流萤");
  });

  it("匹配分类与快捷操作", () => {
    const cat = build({ query: "光锥", scope: "category" });
    expect(cat).toHaveLength(1);
    expect(cat[0].activation).toEqual({
      kind: "navigate",
      view: { kind: "type", id: 1, name: "光锥" },
    });
    const act = build({ query: "设置", scope: "all" });
    expect(act[0].kind).toBe("action");
    if (act[0].activation.kind === "run") {
      act[0].activation.run();
      expect(openSettings).toHaveBeenCalledTimes(1);
    }
  });

  it("全局搜索支持标签并打开立绘、光锥和原神武器下的 Mod 详情", () => {
    const tags = [{ id: 6, name: "Wallpaper", mod_ids: [10, 11] }];
    const tagged = build({
      query: " WALLpaper ", weapons, byMod: new Map([[10, tags], [11, tags]]),
      mods: [{ ...mods[0], category_id: 1 }, { ...mods[1], character: "Verdict" }],
    });
    expect(tagged.map((row) => row.key)).toEqual(["mod:10", "mod:11"]);
    expect(tagged[0].subtitle).toContain("Wallpaper");
    expect(tagged[0].activation).toEqual({
      kind: "navigate", view: { kind: "character", name: "Firefly", display: "流萤", categoryId: 1, categoryName: "光锥" },
      filter: "夏日外观",
    });
    expect(tagged[1].activation).toEqual({
      kind: "navigate", view: { kind: "weapon", name: "Verdict", display: "裁断", categoryId: 9, categoryName: "武器" },
      filter: "场景天幕",
    });
    const portrait = build({ scope: "mod", categories: [{ ...categories[0], kind: "portrait", name: "立绘" }],
      mods: [{ ...mods[0], category_id: 1 }] });
    expect(portrait[0].activation).toMatchObject({ view: { kind: "character", categoryName: "立绘" } });
  });
  it("Mod 结果携带所属角色或分类与筛选词", () => {
    const own = build({ query: "夏日", scope: "mod" });
    expect(own[0].title).toBe("夏日外观");
    expect(own[0].meta).toBe("已启用");
    expect(own[0].tone).toBe("accent");
    expect(own[0].activation).toEqual({
      kind: "navigate",
      view: { kind: "character", name: "Firefly", display: "流萤" },
      filter: "夏日外观",
    });

    const categorized = build({ query: "场景", scope: "mod" });
    expect(categorized[0].title).toBe("场景天幕");
    expect(categorized[0].subtitle).toContain("武器");
    expect(categorized[0].subtitle).toContain("外部");
    expect(categorized[0].meta).toBe("未启用");
    expect(categorized[0].activation).toEqual({
      kind: "navigate",
      view: { kind: "type", id: 9, name: "武器" },
      filter: "场景天幕",
    });
  });

  it("武器结果按范围列出并跳转到武器详情", () => {
    const results = build({ query: "护摩", scope: "weapon", weapons });
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe("护摩之杖");
    expect(results[0].subtitle).toContain("武器");
    expect(results[0].subtitle).toContain("长柄武器");
    expect(results[0].activation).toEqual({
      kind: "navigate",
      view: {
        kind: "weapon",
        name: "Staff of Homa",
        display: "护摩之杖",
        categoryId: 9,
        categoryName: "武器",
      },
    });
    expect(searchHeading("weapon", "")).toBe("全部武器");
    const all = build({ scope: "all", query: "裁断", weapons });
    expect(all[0].title).toBe("裁断");
    expect(all[0].meta).toBe("1/1 已启用");
  });

  it("角色精确匹配排在只匹配角色的 Mod 之前", () => {
    const results = build({ query: "流萤" });
    expect(results[0].title).toBe("流萤");
    expect(results.slice(1).every((r) => r.kind === "mod")).toBe(true);
  });

  it("范围筛选仅返回对应类型且无匹配时为空", () => {
    expect(build({ scope: "character" }).map((r) => r.title)).toEqual(["流萤", "黄泉"]);
    expect(build({ scope: "mod", query: "光锥" })).toEqual([]);
    expect(build({ scope: "category", query: "设置" })).toEqual([]);
  });
});
