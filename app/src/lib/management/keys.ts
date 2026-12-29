import type { KeyReport, KeyRow, ModKeyBindingDto } from "$lib/api";

// 正向、回退键共同计入。原始 INI 中的限制条件可能不同，因此只提示“可能重叠”。
function chords(k: ModKeyBindingDto) {
  const normalize = (s: string) => s.toUpperCase().split(" + ").sort().join(" + ");
  return [...new Set([normalize(k.formatted_key), normalize(k.formatted_back ?? "")].filter(Boolean))];
}

export function keyHits(report: KeyReport | null, names: ReadonlyMap<string, string>) {
  const byChord = new Map<string, { mods: Map<number, KeyRow>; enabled: number }>();
  const entries = (report?.rows ?? []).flatMap((row) => {
    const label = names.get(row.entry.character) ?? row.entry.character;
    return row.keys.map((key) => {
      const combinations = chords(key);
      for (const chord of combinations) {
        const usage = byChord.get(chord) ?? { mods: new Map<number, KeyRow>(), enabled: 0 };
        if (!usage.mods.has(row.entry.id) && row.enabled) usage.enabled++;
        usage.mods.set(row.entry.id, row);
        byChord.set(chord, usage);
      }
      const text = [label, row.entry.character, row.entry.name, key.section, key.key, key.formatted_key,
        key.back, key.formatted_back, key.alias, key.comment, key.variable].join(" ").toLowerCase();
      return { row, label, key, combinations, text };
    });
  });
  return entries.map((entry) => {
    const used = entry.combinations.map((c) => byChord.get(c)!).filter((usage) => usage.mods.size > 1);
    const active = entry.row.enabled && used.some((usage) => usage.enabled > 1);
    const others = () => [...new Map(used.flatMap((u) => [...u.mods])).values()]
      .filter((row) => row.entry.id !== entry.row.entry.id);
    return { ...entry, active, shared: !!used.length, others };
  }).sort((a, b) => Number(b.active) - Number(a.active) || Number(b.row.enabled) - Number(a.row.enabled) ||
    a.label.localeCompare(b.label, "zh-CN") || a.row.entry.name.localeCompare(b.row.entry.name, "zh-CN"));
}
export type KeyHit = ReturnType<typeof keyHits>[number];
