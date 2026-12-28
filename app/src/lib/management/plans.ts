import type { ModIndexDto, Plan } from "$lib/api";

export const maxPlanSize = 4 * 1024 * 1024;
interface Source { character: string; name: string }
interface Document { name: string; note: string; mods: Source[] }
export interface Resolved { source: Source; match: number | null; reason: string }

function validText(v: unknown, max: number): v is string {
  return typeof v === "string" && v.trim() !== "" && [...v].length <= max && !/\p{Cc}/u.test(v);
}

export function parsePlan(text: string, game: string): Document {
  if (text.length > maxPlanSize) throw new Error("文件超过 4 MB");
  let d;
  try { d = JSON.parse(text.replace(/^\uFEFF/, "")); }
  catch { throw new Error("无法解析 JSON 文件"); }
  if (d?.format !== "liquimod.preset" || d.version !== 1) throw new Error("请选择 LiquiMod 预设文件");
  if (d.game !== game) throw new Error("预设属于其他游戏，请切换到对应游戏");
  if (!validText(d.name, 80) || typeof d.note !== "string" || [...d.note].length > 500 || d.note.includes("\0")
    || !Array.isArray(d.mods) || d.mods.length > 10000) throw new Error("预设名称、备注或成员数量不符合要求");
  const mods = d.mods.map((m: Source) => {
    if (!validText(m?.character, 255) || !validText(m.name, 255)) throw new Error("成员缺少角色或 Mod 名称");
    return { character: m.character, name: m.name };
  });
  return { name: d.name, note: d.note, mods };
}

function key(m: Source) { return JSON.stringify([m.character, m.name].map((s) => s.trim().toLowerCase())); }

export function resolvePlan(sources: Source[], mods: ModIndexDto[]): Resolved[] {
  const index = new Map<string, number[]>();
  const known = new Set<string>();
  for (const mod of mods) {
    const k = key(mod);
    const ids = index.get(k) ?? [];
    ids.push(mod.id);
    index.set(k, ids);
  }
  const selected = new Set<number>();
  for (const m of mods) known.add(m.name.trim().toLowerCase());
  return sources.map((source) => {
    const matches = index.get(key(source)) ?? [];
    if (matches.length !== 1) {
      const duplicate = known.has(source.name.trim().toLowerCase());
      return { source, match: null, reason: matches.length ? "同名多项" : duplicate ? "角色不同" : "未找到" };
    }
    if (selected.has(matches[0])) return { source, match: null, reason: "重复成员" };
    selected.add(matches[0]);
    return { source, match: matches[0], reason: "已匹配" };
  });
}

export function downloadPlan(plan: Plan, mods: ModIndexDto[], game: string) {
  const byId = new Map(mods.map((m) => [m.id, m]));
  const members = plan.mod_ids.map((id) => {
    const m = byId.get(id);
    if (!m) throw new Error("请先处理缺失的 Mod");
    return { character: m.character, name: m.name };
  });
  const blob = new Blob([JSON.stringify({ format: "liquimod.preset", version: 1, game, name: plan.name, note: plan.note, mods: members }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.download = "LiquiMod-preset.json";
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
