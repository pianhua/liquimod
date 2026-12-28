import type {
  CategoryDto, CharacterSummary, ImportCandidate, ImportPreview, WeaponSummary,
} from "$lib/api";
import { importProgress } from "./install.svelte";

export type ImportAction = (kind: "archive" | "folder" | "batch") => void;

export function managedImportOptions(running: boolean, action?: ImportAction) {
  const reason = running ? "游戏运行中，退出后可操作" : importProgress.active ? "请等待当前批次完成" : "";
  const choices = [
    ["archive", "导入压缩包"],
    ["folder", "导入文件夹"],
    ["batch", "批量导入", "混合添加，先核对后安装"],
  ] as const;
  return choices.map(([id, label, detail]) => ({
    id, label, detail, reason, disabled: !!reason || !action, action: () => action?.(id),
  }));
}

export interface ImportTarget {
  id: string;
  label: string;
  group: "角色" | "武器" | "分类";
  image?: string | null;
  search: string;
}

export function importTargets(
  characters: CharacterSummary[],
  weapons: WeaponSummary[],
  categories: CategoryDto[],
): Map<string, ImportTarget> {
  const targets = new Map<string, ImportTarget>();
  for (const category of [...categories].sort((a, b) => a.ord - b.ord)) {
    const id = category.kind;
    if (!id) continue;
    const label = id === "weapon" ? "未归属武器 / 通用" : category.name;
    targets.set(id, { id, label, group: "分类", search: [id, label, category.name].join(" ").toLowerCase() });
  }
  for (const item of [...characters, ...weapons]) {
    const id = item.internal_name;
    if (id === "others") continue;
    const group = "weapon_type" in item ? "武器" : "角色";
    const label = item.display_name;
    const keys = "keys" in item ? item.keys : [];
    targets.set(id, {
      id, label, group, image: item.image,
      search: [id, label, group, ...(keys ?? [])].join(" ").toLowerCase(),
    });
  }
  return targets;
}

export interface ImportRow {
  path: string;
  fileName: string;
  stage: "waiting" | "reading" | "ready" | "locked" | "error";
  selected: boolean;
  manual: string | null;
  preview: ImportPreview | null;
  error: string;
}

export function newImportRow(path: string): ImportRow {
  return {
    path, fileName: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path,
    stage: "waiting", selected: true, manual: null, preview: null, error: "",
  };
}

const sources = { name: "来源名称", path: "内部文件名", ini: "INI 配置", text: "说明文件" };

export function evidence(candidate: ImportCandidate): string {
  return sources[candidate.source] + " · " + candidate.keyword;
}

// SQLite 的标识是 (character, name)，Windows 目录还要防止大小写碰撞。
export function destinationKey(target: string, name: string) {
  return target.toLowerCase() + "\0" + name.toLowerCase();
}

function resolveRow(row: ImportRow, targets: Map<string, ImportTarget>, current: string | null) {
  const candidates = row.preview?.candidates ?? [];
  const context = current ? targets.get(current) : undefined;
  const first = candidates.length === 1 ? targets.get(candidates[0].target) : undefined;
  // 当前目标与图鉴命中矛盾时，让用户决定。通用武器页允许细化到一把武器。
  const mismatch = context && first && context.id !== first.id &&
    !(context.id === "weapon" && first.group === "武器");
  const suggested = candidates.length === 0 ? context : mismatch ? undefined : first;
  const target = row.manual ? targets.get(row.manual) : suggested;
  const key = row.preview && target ? destinationKey(target.id, row.preview.name) : null;
  let detail = "";
  if (row.stage === "error") detail = row.error;
  else if (row.stage === "locked") detail = row.error || "需要压缩包密码";
  else if (row.stage === "reading") detail = "正在读取文件…";
  else if (row.stage === "waiting") detail = "等待分析";
  else if (row.manual) detail = "手动指定";
  else if (mismatch) detail = "识别为" + first.label + "，与当前目标不同";
  else if (candidates.length > 1) detail = candidates.map((c) => targets.get(c.target)?.label ?? c.target).join("、");
  else if (candidates[0]) detail = evidence(candidates[0]);
  else detail = context ? "沿用当前目标" : "没有找到匹配的角色或武器";
  return { row, target, key, detail, candidates, mismatch };
}

export function reviewRows(
  rows: ImportRow[],
  targets: Map<string, ImportTarget>,
  current: string | null,
  occupied: Set<string>,
) {
  const resolved = rows.map((row) => resolveRow(row, targets, current));
  const counts = new Map<string, number>();
  const names = new Map<string, number>();
  for (const { row, key } of resolved) {
    const name = row.fileName.toLowerCase();
    names.set(name, (names.get(name) ?? 0) + 1);
    if (row.selected && key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return resolved.map((item) => {
    const { row, key, candidates, mismatch } = item;
    let issue = "";
    if (row.stage === "error") issue = "分析失败";
    else if (row.stage === "locked") issue = "需要密码";
    else if (row.stage === "ready") {
      if (!key) issue = mismatch ? "目标不符" : candidates.length > 1 ? "多个匹配" : "未匹配";
      else if (occupied.has(key)) issue = "库内重名";
      else if ((counts.get(key) ?? 0) > 1) issue = "批内重名";
    }
    const pending = row.stage === "reading" || row.stage === "waiting";
    const parent = (names.get(row.fileName.toLowerCase()) ?? 0) > 1
      ? row.path.replaceAll("\\", "/").split("/").filter(Boolean).slice(0, -1).join("/")
      : "";
    return { ...item, parent, issue, pending, ready: !issue && !pending && !!key };
  });
}

export type ReviewedRow = ReturnType<typeof reviewRows>[number];
