import type { KeyReport, KeyRow, ModKeyBindingDto } from "$lib/api";

const compare = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" }).compare;
const keyNames = new Map([
  ["CONTROL", "CTRL"], ["MENU", "ALT"], ["ESCAPE", "ESC"], ["RETURN", "ENTER"],
  ["UP", "↑"], ["DOWN", "↓"], ["LEFT", "←"], ["RIGHT", "→"], ["OEM_PLUS", "+"],
  ["上", "↑"], ["下", "↓"], ["左", "←"], ["右", "→"], ["空格", "SPACE"], ["回车", "ENTER"],
]);

const padButtons = new Map([
  ["RIGHT_SHOULDER", "RB"], ["LEFT_SHOULDER", "LB"], ["LEFT_TRIGGER", "LT"], ["RIGHT_TRIGGER", "RT"],
  ["LEFT_THUMB", "LS"], ["RIGHT_THUMB", "RS"], ["DPAD_UP", "↑"], ["DPAD_DOWN", "↓"],
  ["DPAD_LEFT", "←"], ["DPAD_RIGHT", "→"], ...["A", "B", "X", "Y", "Back", "Start", "Guide"]
    .map((key): [string, string] => [key.toUpperCase(), key]),
]);

/** 保留手柄编号，未知标识原样展示。原始 INI 的按键值仍用于别名和详情。 */
export function displayChord(label: string): string {
  if (!label.includes("XB")) return label;
  return label.replace(/\bXB([1-4]?)_([A-Z_]+)\b/g, (raw, index, key) => {
    const button = padButtons.get(key);
    return button ? "手柄" + index + " " + button : raw;
  });
}

function part(value: string) {
  const raw = value.trim().toUpperCase().replace(/^VK_/, "").replace(/^NUM(?:PAD)?\s*(\d)$/, "NUM$1");
  if (raw.startsWith("XB") || raw.startsWith("手柄")) return displayChord(raw).toUpperCase().replace(/^(手柄\d?)\s+/, "$1");
  return keyNames.get(raw) ?? raw;
}

/** 只归一化用于比较的按键。按键原文、条件、段名和别名仍以来源为准。 */
export function chordId(label: string) {
  const raw = label.trim().replaceAll("＋", "+");
  if (!raw) return "";
  // 保留字面上的加号键，例如 Ctrl + +，与单独 Ctrl 区分。
  const hasPlus = raw === "+" || /\+\s*\+$/.test(raw);
  const parts = raw.split("+").map(part).filter(Boolean);
  if (hasPlus) parts.push("+");
  return parts.sort().join("\u001f");
}

function chords(k: ModKeyBindingDto, getId: (label: string) => string) {
  const key = getId(k.formatted_key);
  const back = k.formatted_back && getId(k.formatted_back);
  if (!key) return back ? [back] : [];
  return back && key !== back ? [key, back] : [key];
}

type Usage = { mods: Map<number, KeyRow>; enabled: number };
export function keyHits(report: KeyReport | null, names: ReadonlyMap<string, string>) {
  const byChord = new Map<string, Usage>();
  const ids = new Map<string, string>();
  const getId = (label: string) => {
    let id = ids.get(label);
    if (id === undefined) ids.set(label, id = chordId(label));
    return id;
  };
  // 按 Mod 排序一次，同一 Mod 下的绑定保留源文件顺序。
  const rows = (report?.rows ?? []).map((row) => ({ row, label: names.get(row.entry.character) ?? row.entry.character }));
  rows.sort((a, b) => compare(a.label, b.label) || compare(a.row.entry.name, b.row.entry.name));
  const entries = rows.flatMap(({ row, label }) => {
    const prefix = [label, row.entry.character, row.entry.name].join(" ").toLowerCase() + " ";
    return row.keys.map((key, index) => {
      const combinations = chords(key, getId);
      for (const chord of combinations) {
        let usage = byChord.get(chord);
        if (!usage) {
          usage = { mods: new Map(), enabled: 0 };
          byChord.set(chord, usage);
        }
        if (!usage.mods.has(row.entry.id)) {
          if (row.enabled) usage.enabled++;
          usage.mods.set(row.entry.id, row);
        }
      }
      const forward = displayChord(key.formatted_key);
      const back = key.formatted_back ? displayChord(key.formatted_back) : "";
      const text = prefix + [key.section, key.key, forward, key.back, back,
        key.alias, key.comment, key.variable, key.key_type].join(" ").toLowerCase();
      return { row, index, label, key, forward, back, combinations, text };
    });
  });
  const hits = entries.map((entry) => {
    const used = entry.combinations.map((c) => byChord.get(c)!).filter((usage) => usage.mods.size > 1);
    const active = entry.row.enabled && used.some((usage) => usage.enabled > 1);
    // 仅在打开详情时合并同键 Mod。避免为每行生成完整的邻居列表。
    const others = () => {
      const mods = new Map<number, KeyRow>();
      for (const usage of used) {
        for (const [id, row] of usage.mods) {
          if (id !== entry.row.entry.id) mods.set(id, row);
        }
      }
      return [...mods.values()].sort((a, b) => Number(b.enabled) - Number(a.enabled) || compare(a.entry.name, b.entry.name));
    };
    const statusFor = (chord: string) => {
      const usage = byChord.get(chord);
      return { count: usage?.mods.size ?? 0, active: entry.row.enabled && (usage?.enabled ?? 0) > 1 };
    };
    return { ...entry, active, shared: used.length > 0, others, statusFor };
  });
  const ranked: (typeof hits)[] = [[], [], []];
  for (const hit of hits) ranked[hit.active ? 0 : hit.row.enabled ? 1 : 2].push(hit);
  return ranked.flat();
}
export type KeyHit = ReturnType<typeof keyHits>[number];

/** 有加号的组合必须落在同一条主键或回退键上，其他词仍为交集检索。 */
export function keyMatcher(search: string) {
  const terms = search.toLowerCase().trim().replaceAll("＋", "+")
    .replace(/\bnum\s+(\d)\b/g, "num$1").replace(/(手柄\d?)\s+(?=[a-z↑↓←→])/g, "$1")
    .replace(/\s*\+\s*/g, "+").split(/\s+/).filter(Boolean);
  const tests = terms.map((term) => {
    const id = chordId(term);
    if (term.includes("+")) return (hit: KeyHit) => (!!id && hit.combinations.includes(id)) ||
      (term !== "+" && hit.text.includes(term));
    return (hit: KeyHit) => hit.text.includes(term) || hit.combinations.some((chord) => chord.split("\u001f").includes(id));
  });
  return (hit: KeyHit) => tests.every((test) => test(hit));
}
