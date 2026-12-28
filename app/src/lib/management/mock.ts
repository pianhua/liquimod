import type { BinItem, ConfigDto, GroupEdit, LibraryIdentity, ModDto, ModGroup, Placement } from "../api";

type Sample = ModDto & { character?: string };
type BinRecord = { item: BinItem; mod: Sample; groups: number[] };
const catalogs = new Map<string, { groups: ModGroup[]; bin: BinRecord[] }>();
let seq = 0;

export function mockManagement(cmd: string, args: Record<string, unknown>, cfg: ConfigDto, mods: Sample[]) {
  const context = args.context as LibraryIdentity | undefined;
  if (context && (context.game !== cfg.active_game || context.library_root !== cfg.library_root)) throw "游戏或仓库已切换";
  const key = JSON.stringify([cfg.active_game, cfg.library_root]);
  if (!catalogs.has(key)) catalogs.set(key, { groups: [], bin: [] });
  const { groups, bin } = catalogs.get(key)!;
  if (cmd === "review_library") {
    const suggestions = mods.filter((m) => m.id === 2 && !m.character).map((m) => ({
      change: { entry: { id: m.id, name: m.name, character: "Firefly", installed_at: m.installed_at },
        destination: "Bailu", stamp: "browser", category_id: null },
      keyword: "Bailu", blocked: m.enabled ? "请先停用该 Mod" : null,
    }));
    return { reviewed: mods.length, external: 0, suggestions, omitted: 0,
      notices: [{ path: "mods/readme.txt", reason: "散落文件，需手动核对" }] };
  }
  if (cmd === "apply_placement") {
    const change = args.change as Placement;
    const mod = mods.find((m) => m.id === change.entry.id);
    if (!mod || mod.enabled) throw "请重新扫描";
    mod.character = change.destination;
    return;
  }
  if (cmd === "uninstall_mod") {
    const index = mods.findIndex((m) => m.id === args.id);
    if (index === -1) return;
    const [mod] = mods.splice(index, 1);
    const previous = groups.filter((g) => g.mod_ids.includes(mod.id));
    for (const g of previous) g.mod_ids = g.mod_ids.filter((id) => id !== mod.id);
    if (mod.storage_kind !== "external") {
      mod.enabled = false;
      bin.unshift({ mod, groups: previous.map((g) => g.id), item: {
        token: String(++seq), name: mod.name, character: mod.character ?? "Firefly",
        size_bytes: mod.size_bytes, file_count: mod.file_count, deleted_at: Math.floor(Date.now() / 1000),
        can_purge: true, problem: null,
      } });
    }
    return;
  }
  if (cmd === "list_recycled") return structuredClone(bin.map((b) => b.item));
  if (cmd === "restore_recycled" || cmd === "purge_recycled") {
    const index = bin.findIndex((b) => b.item.token === args.token);
    if (index === -1) throw "回收站记录已变化";
    const record = bin[index];
    if (cmd === "restore_recycled") {
      if (mods.some((m) => m.path === record.mod.path)) throw "存在同名 Mod";
      mods.push(record.mod);
      for (const g of groups) if (record.groups.includes(g.id)) g.mod_ids.push(record.mod.id);
    } else if (record.item.name !== args.name) throw "确认名称不一致";
    bin.splice(index, 1);
    return;
  }
  const edit = args.edit as GroupEdit | undefined;
  if (edit) {
    const index = groups.findIndex((g) => g.id === edit.original?.id);
    if (edit.original && index < 0) throw "分组内容已变化";
    if (edit.kind === "delete") groups.splice(index, 1);
    else {
      const row = { id: edit.original?.id ?? ++seq, name: edit.name, character: edit.character, mod_ids: edit.members.map((m) => m.id) };
      if (index >= 0) groups[index] = row;
      else groups.push(row);
    }
  }
  return structuredClone(groups);
}
