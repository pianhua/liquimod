import { getContext, setContext } from "svelte";
import { api, type LibraryIdentity, type ModGroup, type ModIndexDto, type ModRef } from "$lib/api";

export const tools = [
  { id: "collections", label: "Mod 合集", hint: "把不同版本或同系列的 Mod 放在一起，不影响文件和启停状态。" },
  { id: "outfits", label: "外观分区", hint: "为同一角色区分不同服装，每个 Mod 同时只属于一个外观分区。" },
  { id: "bin", label: "回收站", hint: "托管 Mod 在这里保留，恢复后保持停用。断开外部连接不占用回收站。" },
] as const;
export type Section = typeof tools[number]["id"];
export type GroupFilter = ModGroup & { ids: ReadonlySet<number> };
export function asRef(m: ModIndexDto): ModRef {
  if (m.installed_at === undefined) throw new Error("请更新索引后重试");
  return { id: m.id, name: m.name, character: m.character, installed_at: m.installed_at };
}

export class ManagementStore {
  private request = 0;
  scope = $state.raw<LibraryIdentity | null>(null);
  groups = $state.raw<ModGroup[]>([]);
  filters = $derived(this.groups.map((g): GroupFilter => ({ ...g, ids: new Set(g.mod_ids) })));
  groupError = $state("");
  ready = $state(false);
  section = $state<Section | null>(null);
  seed = $state.raw<number[]>([]);
  busy = $state(false);

  createMenu(ids: number[]) {
    return {
      id: "group-selection", label: "整理到分组", icon: "category",
      children: [
        { id: "make-collection", label: "新建合集…", action: () => this.open("collections", ids) },
        { id: "make-outfit", label: "新建外观分区…", action: () => this.open("outfits", ids) },
      ],
    };
  }

  open(section: Section = "collections", seed: number[] = []) {
    if (!this.scope || this.busy) return;
    this.seed = seed;
    this.section = section;
  }

  async sync(scope: LibraryIdentity | null) {
    const seq = ++this.request;
    if (scope?.game !== this.scope?.game || scope?.library_root !== this.scope?.library_root) {
      this.scope = scope;
      this.section = null;
      this.seed = [];
      this.groups = [];
      this.groupError = "";
      this.ready = this.busy = false;
    }
    if (!scope) return;
    try {
      const groups = await api.listGroups(scope);
      if (seq !== this.request) return;
      this.replace(groups ?? []);
    } catch (e) {
      if (seq === this.request) this.groupError = String(e);
    }
  }

  replace(groups: ModGroup[]) {
    this.request++;
    this.groups = groups;
    this.ready = true;
    this.groupError = "";
  }
}

const key = Symbol("management");
export function provideManagement() {
  return setContext(key, new ManagementStore());
}
export function currentManagement() {
  return getContext<ManagementStore | undefined>(key);
}
