import type { CharacterSummary, CategoryDto, ModIndexDto, WeaponSummary } from "$lib/api";
import { weaponTypeLabel } from "$lib/elements";
import type { View } from "$lib/view";

export type SearchScope = "all" | "character" | "weapon" | "mod" | "category" | "action";
export type SearchKind = Exclude<SearchScope, "all">;
export type SearchIconKey =
  | "character"
  | "weapon"
  | "mod"
  | "category"
  | "home"
  | "favorite"
  | "settings"
  | "diagnostics"
  | "theme"
  | "rescan";

export interface SearchAction {
  id: string;
  label: string;
  detail: string;
  meta?: string;
  keywords?: string;
  icon: SearchIconKey;
  run: () => void;
}

export type SearchActivation =
  | { kind: "navigate"; view: View; filter?: string }
  | { kind: "run"; run: () => void };

export interface SearchResult {
  key: string;
  kind: SearchKind;
  title: string;
  subtitle: string;
  meta: string;
  tone?: "accent" | "warn";
  icon: SearchIconKey;
  image?: string | null;
  activation: SearchActivation;
}

export const SEARCH_SCOPES: { id: SearchScope; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "character", label: "角色" },
  { id: "mod", label: "Mod" },
  { id: "category", label: "分类" },
  { id: "action", label: "操作" },
];

const MAX_RESULTS = 60;
const KIND_PRIORITY: Record<SearchKind, number> = {
  character: 0,
  weapon: 1,
  mod: 2,
  category: 3,
  action: 4,
};

interface Ranked {
  score: number;
  order: number;
  matched: boolean;
  item: SearchResult;
}

function bestScore(fields: Array<string | null | undefined>, q: string): number {
  let best = -1;
  for (const field of fields) {
    if (!field) continue;
    const text = field.toLowerCase();
    if (text === q) return 0;
    let score = -1;
    if (text.startsWith(q)) score = 1;
    else if (text.includes(q)) score = 2;
    if (score >= 0 && (best < 0 || score < best)) best = score;
    if (best === 0) break;
  }
  return best;
}

export function searchHeading(scope: SearchScope, query: string): string {
  if (query.trim()) return "搜索结果";
  switch (scope) {
    case "character":
      return "全部角色";
    case "weapon":
      return "全部武器";
    case "mod":
      return "全部 Mod";
    case "category":
      return "全部分类";
    default:
      return "快捷操作";
  }
}

export function buildSearchResults(args: {
  query: string;
  scope: SearchScope;
  characters: CharacterSummary[];
  weapons?: WeaponSummary[];
  categories: CategoryDto[];
  mods: ModIndexDto[];
  actions: SearchAction[];
}): SearchResult[] {
  const { characters, categories, mods, actions } = args;
  const weapons = args.weapons ?? [];
  const q = args.query.trim().toLowerCase();
  const scope = args.scope;

  const characterMap = new Map(characters.map((c) => [c.internal_name, c]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const charDisplay = (internal: string) =>
    characterMap.get(internal)?.display_name ??
    (internal === "others" ? "其他" : internal);

  const characterRows: Ranked[] = characters.map((c, order) => {
    const score = q ? bestScore([c.display_name, c.internal_name, ...(c.keys ?? [])], q) : 0;
    const subtitle = ["角色"];
    if (c.internal_name !== c.display_name) subtitle.push(c.internal_name);
    if (c.is_favorite) subtitle.push("已收藏");
    return {
      score,
      order,
      matched: !q || score >= 0,
      item: {
        key: `character:${c.internal_name}`,
        kind: "character",
        title: c.display_name,
        subtitle: subtitle.join(" · "),
        meta: c.total > 0 ? `${c.enabled}/${c.total} 已启用` : "暂无 Mod",
        tone: c.enabled > 0 ? "accent" : undefined,
        icon: "character",
        image: c.image,
        activation: {
          kind: "navigate",
          view: { kind: "character", name: c.internal_name, display: c.display_name },
        },
      },
    };
  });


  const weaponCategory = categories.find((c) => c.kind === "weapon");
  const weaponRows: Ranked[] = weapons.map((w, order) => {
    const score = q ? bestScore([w.display_name, w.internal_name], q) : 0;
    const subtitle = ["武器"];
    if (w.weapon_type) subtitle.push(weaponTypeLabel(w.weapon_type));
    if (w.internal_name !== w.display_name) subtitle.push(w.internal_name);
    return {
      score,
      order,
      matched: !q || score >= 0,
      item: {
        key: `weapon:${w.internal_name}`,
        kind: "weapon",
        title: w.display_name,
        subtitle: subtitle.join(" · "),
        meta: w.total > 0 ? `${w.enabled}/${w.total} 已启用` : "暂无 Mod",
        tone: w.enabled > 0 ? "accent" : undefined,
        icon: "weapon",
        image: w.image,
        activation: {
          kind: "navigate",
          view: {
            kind: "weapon",
            name: w.internal_name,
            display: w.display_name,
            categoryId: weaponCategory?.id ?? null,
            categoryName: weaponCategory?.name,
          },
        },
      },
    };
  });

  const categoryRows: Ranked[] = categories.map((c, order) => {
    const score = q ? bestScore([c.name], q) : 0;
    return {
      score,
      order,
      matched: !q || score >= 0,
      item: {
        key: `category:${c.id}`,
        kind: "category",
        title: c.name,
        subtitle: `分类 · ${c.kind ? "固定分类" : "自定义分类"}`,
        meta: `${c.mod_count} 个 Mod`,
        icon: "category",
        activation: { kind: "navigate", view: { kind: "type", id: c.id, name: c.name } },
      },
    };
  });

  const modRows: Ranked[] = mods.map((m, order) => {
    const display = charDisplay(m.character);
    const cat = m.category_id != null ? categoryMap.get(m.category_id) : undefined;
    const nameScore = q ? bestScore([m.name], q) : 0;
    const charScore = q ? bestScore([display], q) : -1;
    const score = !q ? 0 : nameScore >= 0 ? nameScore : charScore >= 0 ? 3 + charScore : -1;
    const subtitle = ["Mod", display];
    if (cat) subtitle.push(cat.name);
    if (m.storage_kind === "external") subtitle.push("外部");
    const view: View = cat
      ? { kind: "type", id: cat.id, name: cat.name }
      : { kind: "character", name: m.character, display };
    return {
      score,
      order,
      matched: !q || score >= 0,
      item: {
        key: `mod:${m.id}`,
        kind: "mod",
        title: m.name,
        subtitle: subtitle.join(" · "),
        meta: m.enabled ? "已启用" : "未启用",
        tone: m.enabled ? "accent" : undefined,
        icon: "mod",
        activation: { kind: "navigate", view, filter: m.name },
      },
    };
  });

  const actionRows: Ranked[] = actions.map((a, order) => {
    const score = q ? bestScore([a.label, a.detail, a.keywords], q) : 0;
    return {
      score,
      order,
      matched: !q || score >= 0,
      item: {
        key: `action:${a.id}`,
        kind: "action",
        title: a.label,
        subtitle: a.detail,
        meta: a.meta ?? "操作",
        icon: a.icon,
        activation: { kind: "run", run: a.run },
      },
    };
  });

  const groups: Record<SearchKind, Ranked[]> = {
    character: characterRows,
    weapon: weaponRows,
    mod: modRows,
    category: categoryRows,
    action: actionRows,
  };

  if (scope === "all" && !q) {
    return actionRows.slice(0, MAX_RESULTS).map((r) => r.item);
  }

  let selected: Ranked[];
  if (scope === "all") {
    selected = [
      ...characterRows,
      ...weaponRows,
      ...modRows,
      ...categoryRows,
      ...actionRows,
    ].filter((r) => r.matched);
    selected.sort(
      (a, b) =>
        a.score - b.score ||
        KIND_PRIORITY[a.item.kind] - KIND_PRIORITY[b.item.kind] ||
        a.order - b.order,
    );
  } else {
    selected = groups[scope].filter((r) => r.matched);
    if (q) selected = [...selected].sort((a, b) => a.score - b.score || a.order - b.order);
  }
  return selected.slice(0, MAX_RESULTS).map((r) => r.item);
}
