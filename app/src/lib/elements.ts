export interface ElementDef {
  id: string;
  label: string;
  color: string;
  /** 24×24 实心图标路径；「全部」无图标 */
  path: string;
}

/** 元素筛选：id 与后端 character.element 对应，图标与配色取自定稿设计。 */
export const ELEMENTS: ElementDef[] = [
  { id: "all", label: "全部", color: "", path: "" },
  { id: "Physical", label: "物理", color: "#adb2bf", path: "M3 21l5-10 4 5zm18 0-5-10-4 5zM7 6l5-4 5 4-5 7z" },
  {
    id: "Fire",
    label: "火",
    color: "#fa8366",
    path: "M13 2c1 6-6 7-4 12-2-1-3-4-3-4-5 8 2 12 5 12-2-4 0-6 2-8 0 3 4 4 1 8 9-3 8-11 4-15 0 5-2 5-2 5 1-5-2-9-3-10z",
  },
  {
    id: "Ice",
    label: "冰",
    color: "#75cefb",
    path: "M11 1h2v9l7-4 1 2-7 4 7 4-1 2-7-4v9h-2v-9l-7 4-1-2 7-4-7-4 1-2 7 4zM7 3l5 3 5-3-5 6zm0 18 5-3 5 3-5-6z",
  },
  { id: "Lightning", label: "雷", color: "#c29af9", path: "M12 2 3 14h8l-3 9 13-14h-8l3-7z" },
  {
    id: "Wind",
    label: "风",
    color: "#62d1b8",
    path: "M2 16c4-10 14-4 15-14 4 12-8 8-15 14zm1 4C9 9 20 18 22 7c3 14-12 6-19 13zm6 1c4-5 10-2 12-5-1 5-8 3-12 5z",
  },
  { id: "Quantum", label: "量子", color: "#969cfb", path: "M12 1 2 9l10 4 10-4zM2 12l9 4v7l-7-6zm20 0-9 4v7l7-6z" },
  {
    id: "Imaginary",
    label: "虚数",
    color: "#efc766",
    path: "M12 1 9 10l-8 2 8 2 3 9 3-9 8-2-8-2zM2 3l6 3-1 2zm20 0-6 3 1 2zM2 21l6-3-1-2zm20 0-6-3 1-2z",
  },
];

/** 《原神》元素筛选：id 与后端 character.element 对应。 */
export const GENSHIN_ELEMENTS: ElementDef[] = [
  { id: "all", label: "全部", color: "", path: "" },
  {
    id: "Pyro",
    label: "火",
    color: "#ff7a52",
    path: "M13 2c1 6-6 7-4 12-2-1-3-4-3-4-5 8 2 12 5 12-2-4 0-6 2-8 0 3 4 4 1 8 9-3 8-11 4-15 0 5-2 5-2 5 1-5-2-9-3-10z",
  },
  {
    id: "Hydro",
    label: "水",
    color: "#4cb8f5",
    path: "M12 2c4 5 7 8.4 7 12.4A7 7 0 0 1 5 14.4C5 10.4 8 7 12 2zm0 5c-2 2.6-4 4.8-4 7.4a4 4 0 0 0 8 0c0-2.6-2-4.8-4-7.4z",
  },
  {
    id: "Anemo",
    label: "风",
    color: "#5fd6bd",
    path: "M2 16c4-10 14-4 15-14 4 12-8 8-15 14zm1 4C9 9 20 18 22 7c3 14-12 6-19 13zm6 1c4-5 10-2 12-5-1 5-8 3-12 5z",
  },
  {
    id: "Electro",
    label: "雷",
    color: "#bb8af5",
    path: "M12 2 3 14h8l-3 9 13-14h-8l3-7z",
  },
  {
    id: "Dendro",
    label: "草",
    color: "#96c95c",
    path: "M20 4C10 4 4 9 4 17c0 1 0 2 1 3 8 0 15-5 15-16z",
  },
  {
    id: "Cryo",
    label: "冰",
    color: "#7dd7fb",
    path: "M11 1h2v9l7-4 1 2-7 4 7 4-1 2-7-4v9h-2v-9l-7 4-1-2 7-4-7-4 1-2 7 4zM7 3l5 3 5-3-5 6zm0 18 5-3 5 3-5-6z",
  },
  {
    id: "Geo",
    label: "岩",
    color: "#e8b94f",
    path: "M12 2 2 9l4 6h12l4-6zM8 17h8l-4 5z",
  },
];

const variant = (id: string, label: string, glyph: string): ElementDef =>
  ({ ...ELEMENTS.find((e) => e.id === glyph)!, id, label });
const ZZZ_ELEMENTS = [ELEMENTS[0], variant("Physical", "物理", "Physical"), variant("Fire", "火", "Fire"),
  variant("Ice", "冰", "Ice"), variant("Electric", "电", "Lightning"), variant("Ether", "以太", "Quantum"),
  variant("Wind", "风", "Wind"), variant("Lumiflux", "流明", "Imaginary")];
const WUWA_ELEMENTS = [ELEMENTS[0], variant("Glacio", "冷凝", "Ice"), variant("Fusion", "热熔", "Fire"),
  variant("Electro", "导电", "Lightning"), variant("Aero", "气动", "Wind"),
  variant("Spectro", "衍射", "Imaginary"), variant("Havoc", "湮灭", "Quantum")];

/** 按游戏 id 选择元素筛选列表；未知游戏回退到《崩坏：星穹铁道》。 */
export function elementsForGame(gameId: string | null | undefined): ElementDef[] {
  switch (gameId?.toLowerCase()) {
    case "genshin": return GENSHIN_ELEMENTS;
    case "zzz": return ZZZ_ELEMENTS;
    case "wuwa": return WUWA_ELEMENTS;
    default: return ELEMENTS;
  }
}

export function elementDefinition(id: string | null | undefined, game?: string): ElementDef | undefined {
  if (!id) return;
  const key = id.toLowerCase();
  return (
    elementsForGame(game).find((e) => e.id.toLowerCase() === key) ??
    ELEMENTS.find((e) => e.id.toLowerCase() === key) ??
    GENSHIN_ELEMENTS.find((e) => e.id.toLowerCase() === key)
  );
}

export function elementLabel(id: string | null | undefined): string {
  return elementDefinition(id)?.label ?? id ?? "";
}

/** 武器类型：id 与后端 weapon_type 对应。 */
export const WEAPON_TYPES: { id: string; label: string }[] = [
  { id: "Sword", label: "单手剑" },
  { id: "Claymore", label: "双手剑" },
  { id: "Polearm", label: "长柄武器" },
  { id: "Catalyst", label: "法器" },
  { id: "Bow", label: "弓" },
];

export function weaponTypeLabel(id: string | null | undefined): string {
  if (!id) return "";
  return WEAPON_TYPES.find((t) => t.id.toLowerCase() === id.toLowerCase())?.label ?? id;
}
