import type { LibraryIdentity, ModTag, TagEdit } from "./api";
import { tagNameError } from "./tags";

const catalogs = new Map<string, ModTag[]>();
let nextId = 4;

/** 浏览器预览专用，真实仓库永远从 SQLite 读取。 */
export function mockTagCatalog(context: LibraryIdentity, edit?: TagEdit): ModTag[] {
  const key = JSON.stringify([context.game, context.library_root]);
  const tags = structuredClone(catalogs.get(key) ?? (context.game === "hsr" ? [
    { id: 1, name: "夏日", mod_ids: [1] },
    { id: 2, name: "常用", mod_ids: [1, 2] },
    { id: 3, name: "特效", mod_ids: [2] },
  ] : []));
  function saveName(name: string, id = nextId++) {
    const error = tagNameError(name, tags.filter((t) => t.id !== id).map((t) => t.name));
    if (error) throw error;
    const tag = tags.find((t) => t.id === id);
    if (tag) tag.name = name.trim();
    else tags.push({ id, name: name.trim(), mod_ids: [] });
    return id;
  }
  if (edit?.kind === "create") saveName(edit.name);
  if (edit?.kind === "rename") saveName(edit.name, edit.id);
  if (edit?.kind === "delete") {
    const index = tags.findIndex((t) => t.id === edit.id && t.name === edit.before);
    if (index < 0 || tags[index].mod_ids.join() !== edit.mod_ids.join()) throw "标签已变更，请刷新后重试";
    tags.splice(index, 1);
  }
  if (edit?.kind === "assign") {
    const add = new Set([...edit.add, ...edit.create.map((name) => saveName(name))]);
    const ids = new Set(edit.mods.map((m) => m.id));
    for (const tag of tags) {
      if (add.has(tag.id)) tag.mod_ids = [...new Set([...tag.mod_ids, ...ids])].sort((a, b) => a - b);
      if (edit.remove.includes(tag.id)) tag.mod_ids = tag.mod_ids.filter((id) => !ids.has(id));
    }
  }
  catalogs.set(key, tags);
  return structuredClone(tags);
}
