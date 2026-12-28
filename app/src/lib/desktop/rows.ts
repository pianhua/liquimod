import type { QuickIndex, QuickMod } from "$lib/api";

export const views = ["全部", "已启用", "收藏"] as const;
export type Filter = typeof views[number];

const collator = new Intl.Collator("zh-CN", { numeric: true });

export function quickRows(index: QuickIndex | undefined) {
  if (!index) return [];
  const tags = new Map<number, string[]>();
  for (const tag of index.tags) {
    for (const id of tag.mod_ids) {
      const list = tags.get(id) ?? [];
      list.push(tag.name);
      tags.set(id, list);
    }
  }
  const enabled = new Map<string, number>();
  for (const m of index.mods) {
    if (m.enabled) enabled.set(m.character, (enabled.get(m.character) ?? 0) + 1);
  }
  return index.mods.map((mod) => {
    const names = tags.get(mod.id) ?? [];
    const count = enabled.get(mod.character) ?? 0;
    const text = [mod.character, mod.label, mod.name, ...names].join(" ").toLowerCase();
    return { mod, tags: names, text, count };
  }).sort((a, b) => collator.compare(a.mod.label, b.mod.label) ||
    collator.compare(a.mod.name, b.mod.name));
}

export function matches(m: QuickMod, view: Filter) {
  return view === "全部" || (view === "已启用" ? m.enabled : m.is_favorite);
}

export function filtered(rows: ReturnType<typeof quickRows>, view: Filter, search: string) {
  const parts = search.toLowerCase().trim().split(/\s+/);
  return rows.filter(({ mod, text }) => matches(mod, view) && parts.every((part) => text.includes(part)));
}
