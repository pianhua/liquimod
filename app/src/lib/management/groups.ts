import type { ModIndexDto, ModGroup } from "../api";

export interface Suggestion { title: string; ids: number[] }

/** 只有至少两个同角色条目且确实含版本后缀时提议。名称中的年份和编号保留。 */
export function versionSuggestions(mods: ModIndexDto[], groups: ModGroup[]): Suggestion[] {
  const grouped = new Set(groups.filter((g) => !g.character).flatMap((g) => g.mod_ids));
  const buckets = new Map<string, Suggestion>();
  const versions = new Set<string>();
  for (const mod of mods) {
    if (grouped.has(mod.id)) continue;
    const name = mod.name.trim();
    const title = name.replace(/[\s._-]*[([【]?\s*(?:(?:ver(?:sion)?\.?|v)\s*\d+(?:\.\d+)*[a-z]?|\d+\.\d+(?:\.\d+)*|第\s*\d+\s*版)\s*[\])】]?$/iu, "").trim();
    if (title.length < 2) continue;
    const key = JSON.stringify([mod.character, title.toLowerCase()]);
    if (name !== title) versions.add(key);
    const bucket = buckets.get(key) ?? { title, ids: [] };
    bucket.ids.push(mod.id);
    buckets.set(key, bucket);
  }
  return [...buckets].filter(([k, v]) => versions.has(k) && v.ids.length > 1).map(([, v]) => v);
}

export function matchMod(mod: ModIndexDto, text: string, names: ReadonlyMap<string, string>) {
  const q = text.trim().toLowerCase();
  return !q || [mod.name, mod.character, names.get(mod.character)].some((s) => s?.toLowerCase().includes(q));
}

export function groupNameError(value: string, group: ModGroup | null, character: string, groups: ModGroup[]) {
  const name = value.trim();
  if (!name) return "请输入名称";
  if (Array.from(name).length > 48 || /\p{Cc}/u.test(name)) return "名称不能超过 48 个字符或含控制字符";
  if (groups.some((g) => g.id !== group?.id && g.character === character && g.name.toLowerCase() === name.toLowerCase())) {
    return "此范围内已存在同名分组";
  }
  return "";
}
