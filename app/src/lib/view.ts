import type { ModDto } from "$lib/api";
import { matchesConditions, type ModConditions, type TagIndex } from "./tags";

export type View =
  | { kind: "home" } // 角色网格（虚拟「角色」大类）
  | { kind: "favorites" } // 我的收藏（会话内派生，不落库）
  | { kind: "type"; id: number; name: string } // 实体分类
  | { kind: "character"; name: string; display: string; categoryId?: number | null; categoryName?: string } // 某角色详情
  | { kind: "weapon"; name: string; display: string; categoryId?: number | null; categoryName?: string }; // 某武器详情（原神武器图鉴）

export type ModSort = "custom" | "recent" | "name" | "enabled" | "size";
export type EnabledFilter = "all" | "on" | "off";

export function viewKey(v: View): string {
  switch (v.kind) {
    case "home":
      return "home";
    case "favorites":
      return "favorites";
    case "type":
      return `type:${v.id}`;
    case "character":
      return `char:${v.name}:${v.categoryId ?? "root"}`;
    case "weapon":
      return `weapon:${v.name}:${v.categoryId ?? "root"}`;
  }
}

export function isExternalOffline(mod: Pick<ModDto, "storage_kind" | "source_available">): boolean {
  return mod.storage_kind === "external" && mod.source_available === false;
}

/** 列表、右键菜单和工具栏共享目标集合。离线检查只限制批量启用，批量禁用沿用原有入口。 */
export function planModToggle(
  mods: ModDto[],
  enable: boolean,
  configured: boolean,
  pending: ReadonlySet<number>,
) {
  const targets: ModDto[] = [];
  let offline = 0;
  let busy = 0;
  for (const mod of mods) {
    if (mod.enabled === enable) continue;
    if (enable && isExternalOffline(mod)) offline++;
    else if (pending.has(mod.id)) busy++;
    else targets.push(mod);
  }
  const skips: string[] = [];
  if (offline) skips.push(`${offline} 个离线来源`);
  if (busy) skips.push(`${busy} 个处理中`);
  let reason = "";
  if (enable && !configured) reason = "请先配置 Mods 目录";
  else if (!targets.length) {
    if (busy) reason = "正在处理所选 Mod";
    else if (offline) reason = "外部源离线";
    else reason = enable ? "当前没有可启用的 Mod" : "当前没有可禁用的 Mod";
  }
  return { targets: reason ? [] : targets, reason, skipped: skips.length ? `跳过 ${skips.join("、")}` : "" };
}

export function filterMods(
  mods: ModDto[],
  query: string,
  enabledFilter: EnabledFilter = "all",
  conditions?: ModConditions,
  byMod?: TagIndex,
): ModDto[] {
  const q = query.trim().toLowerCase();
  return mods.filter((m) => {
    if (enabledFilter === "on" && !m.enabled) return false;
    if (enabledFilter === "off" && m.enabled) return false;
    const tags = byMod?.get(m.id) ?? [];
    if (conditions && !matchesConditions(m, conditions, tags)) return false;
    return !q || m.name.toLowerCase().includes(q) || tags.some((tag) => tag.name.toLowerCase().includes(q));
  });
}

export function sortMods(mods: ModDto[], sort: ModSort): ModDto[] {
  const arr = [...mods];
  return arr.sort((a, b) => {
    // 自定义拖拽模式下：100% 遵从用户的拖拽物理序号
    if (sort === "custom") {
      return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    }

    // 其它常规排序模式下：💖 喜爱/置顶优先
    const favA = a.is_favorite ? 1 : 0;
    const favB = b.is_favorite ? 1 : 0;
    if (favA !== favB) return favB - favA;

    switch (sort) {
      case "recent":
        return b.installed_at - a.installed_at;
      case "name":
        return a.name.localeCompare(b.name, "zh-Hans-CN");
      case "enabled":
        return Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name, "zh-Hans-CN");
      case "size":
        return b.size_bytes - a.size_bytes;
      default:
        return 0;
    }
  });
}

export function mergeVisibleOrder(fullIds: number[], visibleIds: number[]): number[] {
  const visibleSet = new Set(visibleIds);
  let visibleIndex = 0;
  return fullIds.map((id) => {
    if (!visibleSet.has(id)) return id;
    return visibleIds[visibleIndex++] ?? id;
  });
}
