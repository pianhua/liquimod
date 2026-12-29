export const gameNames = {
  hsr: "崩坏：星穹铁道",
  genshin: "原神",
  zzz: "绝区零",
  wuwa: "鸣潮",
} as const;

export type GameId = keyof typeof gameNames;

export function isGameId(value: string): value is GameId {
  return Object.hasOwn(gameNames, value);
}

export function normalizeGame(value?: string | null): GameId {
  const id = value?.toLowerCase() ?? "";
  return isGameId(id) ? id : "hsr";
}

export const gameCores = { hsr: "SRMI", genshin: "GIMI", zzz: "ZZMI", wuwa: "WWMI" } as const satisfies Record<GameId, string>;
export const assetKeys = { hsr: "Honkai", genshin: "Genshin", zzz: "ZZZ", wuwa: "WuWa" } as const satisfies Record<GameId, string>;
export const gamePrograms = {
  hsr: ["StarRail.exe"],
  genshin: ["GenshinImpact.exe", "YuanShen.exe"],
  zzz: ["ZenlessZoneZero.exe"],
  wuwa: ["Wuthering Waves.exe", "WutheringWaves.exe"],
} as const satisfies Record<GameId, readonly string[]>;

export const builtInGames = (Object.keys(gameNames) as GameId[]).map((id) => ({
  id, display_name: gameNames[id], core_package: gameCores[id], asset_key: assetKeys[id],
  supports_runtime: true,
  process_names: id === "wuwa" ? ["Client-Win64-Shipping.exe", ...gamePrograms[id]] : [...gamePrograms[id]],
}));

export function supportsRuntime(game: string): game is GameId {
  return Object.hasOwn(gameCores, game);
}
