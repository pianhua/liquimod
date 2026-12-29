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

export function supportsRuntime(game: string): game is "hsr" | "genshin" {
  return game === "hsr" || game === "genshin";
}
