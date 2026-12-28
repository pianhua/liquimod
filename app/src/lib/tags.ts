import type { ModDto, ModTag } from "./api";
import type { GroupFilter } from "./management/store.svelte";

export interface ModConditions {
  collection?: GroupFilter;
  outfit?: GroupFilter;
  tagIds: number[];
  match: "all" | "any";
  untagged: boolean;
  source: "all" | "managed" | "external";
  favorite: boolean;
}

export function emptyConditions(): ModConditions {
  return { tagIds: [], match: "all", untagged: false, source: "all", favorite: false };
}

export type TagIndex = ReadonlyMap<number, readonly ModTag[]>;

export function indexTags(tags: readonly ModTag[]): TagIndex {
  const index = new Map<number, ModTag[]>();
  for (const tag of tags) {
    for (const id of tag.mod_ids) {
      const row = index.get(id);
      if (row) row.push(tag);
      else index.set(id, [tag]);
    }
  }
  return index;
}

export function matchesConditions(
  mod: Pick<ModDto, "id" | "is_favorite" | "storage_kind">,
  conditions: ModConditions,
  tags: readonly ModTag[],
) {
  if (conditions.collection && !conditions.collection.ids.has(mod.id)) return false;
  if (conditions.outfit && !conditions.outfit.ids.has(mod.id)) return false;
  if (conditions.favorite && !mod.is_favorite) return false;
  if (conditions.source !== "all" && conditions.source !== (mod.storage_kind ?? "managed")) return false;
  if (conditions.untagged) return !tags.length;
  if (!conditions.tagIds.length) return true;
  const hasTag = (id: number) => tags.some((tag) => tag.id === id);
  return conditions.match === "all" ? conditions.tagIds.every(hasTag) : conditions.tagIds.some(hasTag);
}

export function tagCounts(mods: readonly { id: number }[], byMod: TagIndex) {
  const counts = new Map<number, number>();
  let untagged = 0;
  for (const { id } of mods) {
    const tags = byMod.get(id);
    if (!tags?.length) untagged++;
    else for (const { id } of tags) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return { counts, untagged };
}

export function tagNameError(input: string, names: string[]): string {
  const name = input.trim();
  if (!name) return "请输入标签名";
  if ([...name].length > 24) return "标签名不能超过 24 个字符";
  if (/\p{Cc}/u.test(name)) return "标签名不能包含换行或控制字符";
  if (names.some((n) => n.toLowerCase() === name.toLowerCase())) return "该标签名已存在";
  return "";
}

export function toggleId(ids: number[], id: number): number[] {
  return ids.includes(id) ? ids.filter((n) => n !== id) : [...ids, id];
}
