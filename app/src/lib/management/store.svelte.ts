import { OnlineStore } from "$lib/online/store.svelte";
import { getContext, setContext } from "svelte";
import { api, type DiagnosticsCenterDto, type LibraryIdentity, type ModGroup, type ModIndexDto, type ModRef } from "$lib/api";

export const tools = [
  { id: "collections", label: "Mod 合集", hint: "把不同版本或同系列的 Mod 放在一起，不影响文件和启停状态。" },
  { id: "outfits", label: "外观分区", hint: "为同一角色区分不同服装，每个 Mod 同时只属于一个外观分区。" },
  { id: "tidy", label: "智能整理", hint: "按文件名和内容检查角色归属。只分析托管目录，散落文件留在原处。" },
  { id: "plans", label: "预设管理", hint: "独立编辑成员和备注，导入或导出 JSON 清单。应用前可预览整个仓库的启停变化。" },
  { id: "keys", label: "按键管理", hint: "检索 INI 按键，查看同键占用。别名只保存在当前仓库，不改写 Mod 文件。" },
  { id: "online", label: "在线资源", hint: "仅从你信任的 HTTPS 目录获取资源，校验后可进入导入预览。" },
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
  keyRevision = $state(0);
  conflicts = $state.raw<{ revision: number; hits: Map<number, string[]> }>();

  recordConflicts(report: DiagnosticsCenterDto, revision: number) {
    const hits = new Map<number, string[]>();
    for (const group of [...report.hash_conflicts, ...report.variable_conflicts]) {
      const label = "hash" in group ? "Hash " + group.hash : "变量 " + group.variable;
      for (const mod of group.conflicting_mods) {
        const existing = hits.get(mod.id) ?? [];
        existing.push(label);
        hits.set(mod.id, existing);
      }
    }
    this.conflicts = { hits, revision };
  }
  readonly online = new OnlineStore();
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
      this.online.setScope(scope);
      this.scope = scope;
      this.conflicts = undefined;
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
