// 浏览器预览和原生版共用新游戏词库。
import zzz from "../../../crates/liquimod-core/assets/zzz/characters.json";
import wuwa from "../../../crates/liquimod-core/assets/wuwa/characters.json";
import type { CharacterSummary } from "./api";

export function resourceCatalog(game: "zzz" | "wuwa"): CharacterSummary[] {
  return (game === "zzz" ? zzz : wuwa).map((role) => ({
    ...role, image: null, total: 0, enabled: 0, is_favorite: false,
  }));
}
