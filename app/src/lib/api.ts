import { assetKeys, builtInGames, gameCores, isGameId, normalizeGame, supportsRuntime, type GameId } from "./games";
import { resourceCatalog } from "./mockCatalog";
import { cachedTheme, type Appearance, type ThemePreferences } from "./theme";
import { invoke } from "@tauri-apps/api/core";
import { readonly, writable } from "svelte/store";
import { weaponTypeLabel } from "./elements";
import { mockTagCatalog } from "./mockTags";
import { mockManagement } from "./management/mock";

export interface ConfigDto extends ThemePreferences {
  active_game: string;
  storage_root: string;
  library_root: string;
  previous_library_root: string | null;
  mods_dir: string | null;
  mod_sources: string[];
  auto_enable: boolean;
  warn_multiple_mods: boolean;
  character_category_name: string;
  game_exe: string | null;
  loader_exe: string | null;
  favorite_characters?: string[];
  work_mode: "play" | "dev";
  injection_delay_ms: number;
  github_token: string;
  github_mirror: string;
  migoto_version?: string | null;
}

export interface MigotoReleaseInfoDto {
  tag_name: string;
  name: string;
  body: string;
  published_at: string | null;
  download_url: string | null;
  asset_name: string | null;
  size_bytes: number | null;
  package?: string;
  signature?: string | null;
  manifest_url?: string | null;
}

export type CorePackage = (typeof gameCores)[GameId] | "XXMI";

export interface CorePackageStatusDto {
  package: CorePackage;
  installed_version: string | null;
  package_dir: string;
  ready: boolean;
  missing_files: string[];
}

export interface CoreInstallTarget {
  game: string;
  package: CorePackage;
  tag: string;
  requestId: string;
}

export interface CoreInstallProgressDto {
  request_id: string;
  progress: { stage: string; percent: number; message: string };
}

export interface GameStatusDto {
  running: boolean;
}

export interface LaunchResultDto {
  success: boolean;
  message: string;
  pid: number | null;
}

export interface MigotoInfoDto {
  root: string;
  ini_path: string;
  game_exe: string | null;
  loader_exe: string | null;
  mods_dir: string | null;
}

export interface CharacterSummary {
  internal_name: string;
  display_name: string;
  image: string | null;
  total: number;
  enabled: number;
  keys?: string[];
  element?: string | null;
  rarity?: number | null;
  is_favorite?: boolean;
}

export interface GameInfoDto {
  id: string;
  display_name: string;
  core_package: string;
  supports_runtime?: boolean;
  asset_key: string;
  process_names: string[];
}

export interface WeaponSummary {
  internal_name: string;
  display_name: string;
  image: string | null;
  total: number;
  enabled: number;
  weapon_type: string | null;
  rarity: number | null;
}

export interface CategoryDto {
  id: number;
  name: string;
  ord: number;
  /** 固定分类标识（lightcone/portrait/scene/npc/other 或 weapon/glider）；undefined = 用户自定义 */
  kind: string | null;
  mod_count: number;
}

export interface ModVariantDto {
  name: string;
}

export interface ModDto {
  id: number;
  target?: RemoveTarget;
  name: string;
  enabled: boolean;
  installed_at: number;
  thumb: string | null;
  size_bytes: number;
  file_count: number;
  path: string;
  category_id: number | null;
  note: string | null;
  cover_image: string | null;
  is_favorite?: boolean;
  sort_order?: number;
  active_variant?: string | null;
  variants?: ModVariantDto[];
  storage_kind?: "managed" | "external";
  source_available?: boolean;
}

/** 全局搜索用的轻量 Mod 索引（含所属角色，不含缩略图与变体）。 */
export interface ModIndexDto {
  id: number;
  installed_at?: number;
  name: string;
  character: string;
  category_id: number | null;
  enabled: boolean;
  is_favorite?: boolean;
  storage_kind: "managed" | "external";
}

export interface ModTag {
  id: number;
  name: string;
  mod_ids: number[];
}

export type ModRef = Pick<ModIndexDto, "id" | "name" | "character"> & { installed_at: number };
export interface RemoveTarget { library_root: string; entry: ModRef; storage_kind: string }
export type ModGroup = ModTag & { character: string };
export interface Placement { entry: ModRef; destination: string; stamp: string; category_id: number | null }
export interface TidyReport {
  reviewed: number;
  external: number;
  suggestions: { change: Placement; keyword: string; blocked: string | null }[];
  notices: { path: string; reason: string }[];
  omitted: number;
}
export type GroupEdit =
  | { kind: "save"; original: ModGroup | null; character: string; name: string; members: ModRef[] }
  | { kind: "delete"; original: ModGroup };

export interface BinItem {
  token: string;
  name: string;
  character: string;
  deleted_at: number;
  size_bytes: number;
  file_count: number;
  problem: string | null;
  can_purge: boolean;
}

export type TagTarget = Pick<ModDto, "id" | "name" | "installed_at">;
export type TagEdit =
  | { kind: "create"; name: string }
  | { kind: "rename"; id: number; before: string; name: string }
  | { kind: "delete"; id: number; before: string; mod_ids: number[] }
  | { kind: "assign"; mods: TagTarget[]; add: number[]; remove: number[]; create: string[] };

export interface StorageInfoDto {
  storage_root: string;
  library_root: string;
  previous_library_root: string | null;
  files: number;
  bytes: number;
  available_bytes: number | null;
  recommended_root: string;
}

export interface StorageMigrationDto {
  storage_root: string;
  library_root: string;
  copied_files: number;
  copied_bytes: number;
  managed_migoto_migrated: boolean;
  deployment_warning: string | null;
}

export interface DesktopOptions { close_to_tray: boolean; shortcut: string | null }
export interface DesktopStatus { active: DesktopOptions; warning: string | null }
export interface QuickMod extends ModRef {
  label: string; enabled: boolean; is_favorite: boolean; source_available: boolean;
}
export interface QuickIndex extends LibraryIdentity, ThemePreferences {
  display_name: string; configured: boolean; warn_multiple: boolean;
  running: boolean; mods: QuickMod[]; tags: ModTag[];
}
export type KeyAlias = { section: string; key: string; alias: string };
export type KeyRow = Pick<ModIndexDto, "enabled" | "category_id" | "storage_kind"> & {
  entry: ModRef;
  keys: ModKeyBindingDto[];
};
export type KeyReport = { rows: KeyRow[]; checked: number; partial: number; truncated: boolean };
export interface ModKeyBindingDto {
  alias_key?: string;
  alias?: string | null;
  section: string;
  key: string;
  formatted_key: string;
  back: string | null;
  formatted_back: string | null;
  key_type: string | null;
  variable: string | null;
  steps: number | null;
  comment: string | null;
}

export interface ConflictModInfoDto {
  id: number;
  character: string;
  name: string;
}

export interface ConflictReportDto {
  hash: string;
  section: string;
  conflicting_mods: ConflictModInfoDto[];
}

export interface VariableConflictDto {
  variable: string;
  conflicting_mods: ConflictModInfoDto[];
}

export interface ModImageDto {
  relative_path: string;
  filename: string;
  size_bytes: number;
  data_url: string;
  is_cover: boolean;
  width?: number;
  height?: number;
}

export interface PresetDto {
  id: number;
  name: string;
  created_at: number;
}

export type Plan = Pick<PresetDto, "id" | "name"> & { note: string; mod_ids: number[] };
export interface PlanEdit {
  original: Plan | null;
  name: string;
  note: string;
  members: ModRef[];
  keep_missing: number[];
}
export type PlanAction = { kind: "apply"; plan: Plan; members: ModRef[] }
  | { kind: "disable_all"; backup: string | null };

export interface PresetMod {
  name: string;
  character: string;
  category: string | null;
}

export interface PresetPreviewDto {
  enable: PresetMod[];
  disable: PresetMod[];
  unchanged: PresetMod[];
  missing: number;
}

export interface ApplyResultDto {
  enabled: number;
  disabled: number;
}

export type InstallResult =
  | { status: "installed"; mod_id: number; name: string; character: string; warnings: string[]; target?: RemoveTarget }
  | { status: "needs_password" };

export interface LibraryIdentity {
  game: GameId;
  library_root: string;
}

export type ImportContext = LibraryIdentity;

export interface ImportCandidate {
  target: string;
  keyword: string;
  source: "name" | "path" | "ini" | "text";
}

export interface ImportPreview {
  name: string;
  folder: boolean;
  stamp: string;
  candidates: ImportCandidate[];
  warnings: string[];
}

export interface InstallReview {
  context: ImportContext;
  stamp: string;
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const mockCharacters: CharacterSummary[] = [
  { internal_name: "Acheron", display_name: "黄泉", image: "acheron.png", total: 3, enabled: 1, element: "Lightning", rarity: 5, is_favorite: false },
  { internal_name: "Firefly", display_name: "流萤", image: "firefly.png", total: 2, enabled: 2, element: "Fire", rarity: 5, is_favorite: false },
  { internal_name: "Castorice", display_name: "遐蝶", image: "castorice.png", total: 1, enabled: 0, element: "Quantum", rarity: 5, is_favorite: false },
  { internal_name: "Cipher", display_name: "赛芙", image: "cipher.png", total: 0, enabled: 0, element: "Quantum", rarity: 5, is_favorite: false },
  { internal_name: "Aglaea", display_name: "阿格莱雅", image: "aglaea.png", total: 5, enabled: 3, element: "Lightning", rarity: 5, is_favorite: false },
  { internal_name: "Anaxa", display_name: "阿纳克萨", image: "anaxa.png", total: 0, enabled: 0, element: "Wind", rarity: 5, is_favorite: false },
  { internal_name: "Archer", display_name: "Archer", image: "archer.png", total: 2, enabled: 1, element: "Quantum", rarity: 4, is_favorite: false },
  { internal_name: "Argenti", display_name: "银枝", image: "argenti.png", total: 0, enabled: 0, element: "Physical", rarity: 5, is_favorite: false },
  { internal_name: "Arlan", display_name: "阿兰", image: "arlan.png", total: 0, enabled: 0, element: "Lightning", rarity: 4, is_favorite: false },
  { internal_name: "Asta", display_name: "艾丝妲", image: "asta.png", total: 1, enabled: 1, element: "Fire", rarity: 4, is_favorite: false },
  { internal_name: "Aventurine", display_name: "砂金", image: "aventurine.png", total: 0, enabled: 0, element: "Imaginary", rarity: 5, is_favorite: false },
  { internal_name: "Bailu", display_name: "白露", image: "bailu.png", total: 0, enabled: 0, element: "Lightning", rarity: 5, is_favorite: false },
  { internal_name: "Others", display_name: "其他", image: null, total: 2, enabled: 0, element: null, rarity: null, is_favorite: false },
];

let mockMods: (ModDto & { character?: string })[] = [
  { id: 1, name: "Summer Skin", enabled: true, installed_at: 1755000000, thumb: null, size_bytes: 12345678, file_count: 42, path: "C:/mock/Library/mods/Firefly/Summer Skin", category_id: null, note: null, cover_image: null, active_variant: "Option A", variants: [{ name: "Option A" }, { name: "Option B" }] },
  { id: 2, name: "Battle FX+", enabled: false, installed_at: 1755100000, thumb: null, size_bytes: 12345678, file_count: 42, path: "C:/mock/Library/mods/Firefly/Battle FX+", category_id: null, note: null, cover_image: null },
  { id: 3, name: "HD Textures", enabled: false, installed_at: 1755200000, thumb: null, size_bytes: 12345678, file_count: 42, path: "C:/mock/Library/mods/Firefly/HD Textures", category_id: 1, note: null, cover_image: null },
];

// 浏览器示例也遵循原生图集的排序规则，便于验证重排和恢复默认后的预览状态。
function mockModImages(cover?: string | null): ModImageDto[] {
  const images = [
    {
      relative_path: "preview.png",
      filename: "preview.png",
      size_bytes: 485200,
      data_url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='800' height='500' viewBox='0 0 800 500'><rect fill='%236366f1' width='800' height='500'/><text fill='white' font-family='sans-serif' font-size='32' font-weight='bold' x='50%25' y='45%25' text-anchor='middle'>主视觉封面 (800x500)</text><text fill='%23e0e7ff' font-family='sans-serif' font-size='18' x='50%25' y='55%25' text-anchor='middle'>preview.png</text></svg>",
      is_cover: true,
      width: 800,
      height: 500,
    },
    {
      relative_path: "screenshots/battle_01.png",
      filename: "battle_01.png",
      size_bytes: 1245000,
      data_url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1920' height='1080' viewBox='0 0 1920 1080'><rect fill='%23059669' width='1920' height='1080'/><text fill='white' font-family='sans-serif' font-size='48' font-weight='bold' x='50%25' y='45%25' text-anchor='middle'>战斗实机刀光截图 1 (1920x1080)</text><text fill='%23d1fae5' font-family='sans-serif' font-size='24' x='50%25' y='55%25' text-anchor='middle'>screenshots/battle_01.png</text></svg>",
      is_cover: false,
      width: 1920,
      height: 1080,
    },
    {
      relative_path: "screenshots/closeup.jpg",
      filename: "closeup.jpg",
      size_bytes: 840000,
      data_url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1440' height='900' viewBox='0 0 1440 900'><rect fill='%23d97706' width='1440' height='900'/><text fill='white' font-family='sans-serif' font-size='40' font-weight='bold' x='50%25' y='45%25' text-anchor='middle'>面部近景细节展示 (1440x900)</text><text fill='%23fef3c7' font-family='sans-serif' font-size='22' x='50%25' y='55%25' text-anchor='middle'>screenshots/closeup.jpg</text></svg>",
      is_cover: false,
      width: 1440,
      height: 900,
    },
    {
      relative_path: "textures/icon.png",
      filename: "icon.png",
      size_bytes: 120000,
      data_url: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='512' height='512' viewBox='0 0 512 512'><rect fill='%23db2777' width='512' height='512'/><text fill='white' font-family='sans-serif' font-size='32' font-weight='bold' x='50%25' y='50%25' text-anchor='middle'>UI 头像图标</text></svg>",
      is_cover: false,
      width: 512,
      height: 512,
    },
  ];
  if (cover) {
    for (const image of images) image.is_cover = image.relative_path === cover;
    images.sort((a, b) => Number(b.is_cover) - Number(a.is_cover));
  }
  return images;
}

let mockPresets: PresetDto[] = [
  { id: 1, name: "日常出战", created_at: 1755000000 },
  { id: 2, name: "截图模式", created_at: 1755100000 },
];
let mockPresetMembers = new Map<number, number[]>([[1, [1]], [2, [2, 3]]]);
let mockPresetNotes = new Map<number, string>();

let mockDesktop: DesktopOptions = { close_to_tray: false, shortcut: null };
const mockAliases = new Map<string, string>();
const mockPasswords: string[] = ["1234"];
const mockCoreVersions = new Map<string, string>();
const mockAssetVersions = new Map<string, string>([["hsr", "2026.08.18"], ["genshin", "2026.08.18"]]);

const mockConfig: ConfigDto = {
  active_game: "hsr",
  storage_root: "C:/mock",
  library_root: "C:/mock/Library",
  previous_library_root: null,
  mods_dir: null,
  mod_sources: [],
  auto_enable: false,
  warn_multiple_mods: true,
  ...cachedTheme(),
  character_category_name: "角色",
  game_exe: null,
  loader_exe: null,
  favorite_characters: [],
  work_mode: "play",
  injection_delay_ms: 0,
  github_token: "",
  github_mirror: "",
  migoto_version: null,
};

const mockHsrCategories: CategoryDto[] = [
  { id: 1, name: "光锥", ord: 1, kind: "lightcone", mod_count: 0 },
  { id: 2, name: "立绘", ord: 2, kind: "portrait", mod_count: 0 },
  { id: 3, name: "场景", ord: 3, kind: "scene", mod_count: 0 },
  { id: 4, name: "NPC", ord: 4, kind: "npc", mod_count: 0 },
  { id: 5, name: "其他", ord: 5, kind: "other", mod_count: 0 },
  { id: 9, name: "武器", ord: 6, kind: null, mod_count: 1 },
];

const mockGenshinCategories: CategoryDto[] = [
  { id: 1, name: "武器", ord: 1, kind: "weapon", mod_count: 0 },
  { id: 2, name: "风之翼", ord: 2, kind: "glider", mod_count: 0 },
  { id: 3, name: "场景", ord: 3, kind: "scene", mod_count: 0 },
  { id: 4, name: "NPC", ord: 4, kind: "npc", mod_count: 0 },
  { id: 5, name: "其他", ord: 5, kind: "other", mod_count: 0 },
];

let mockCategories: CategoryDto[] = mockHsrCategories;

const mockGenshinCharacters: CharacterSummary[] = [
  { internal_name: "Albedo", display_name: "阿贝多", image: "Albedo.png", total: 0, enabled: 0, element: "Geo", rarity: 5, is_favorite: false },
  { internal_name: "Furina", display_name: "芙宁娜", image: "Furina.png", total: 0, enabled: 0, element: "Hydro", rarity: 5, is_favorite: false },
  { internal_name: "Neuvillette", display_name: "那维莱特", image: "Neuvillette.png", total: 0, enabled: 0, element: "Hydro", rarity: 5, is_favorite: false },
  { internal_name: "Paimon", display_name: "派蒙", image: "Paimon.png", total: 0, enabled: 0, element: null, rarity: null, is_favorite: false },
];

const mockGenshinWeapons: WeaponSummary[] = [
  { internal_name: "The Catch", display_name: "「渔获」", image: "The_Catch.png", total: 0, enabled: 0, weapon_type: "Polearm", rarity: 4 },
  { internal_name: "A Thousand Floating Dreams", display_name: "千夜浮梦", image: "A_Thousand_Floating_Dreams.png", total: 0, enabled: 0, weapon_type: "Catalyst", rarity: 5 },
  { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 0, enabled: 0, weapon_type: "Polearm", rarity: 5 },
  { internal_name: "Verdict", display_name: "裁断", image: "Verdict.webp", total: 0, enabled: 0, weapon_type: "Claymore", rarity: 5 },
];

const mockGames: GameInfoDto[] = builtInGames;
// 保留未配置目录的原神档案以覆盖首次配置提示，其余新档案使用独立托管目录。
const mockPaths = new Map<string, Pick<ConfigDto, "game_exe" | "mods_dir">>([
  ["genshin", { game_exe: null, mods_dir: null }],
]);
const mockReleases = { hsr: "v2.4.3", genshin: "v8.9.6", zzz: "v1.5.3", wuwa: "v1.2.2" };

const mockRosters = { hsr: mockCharacters, genshin: mockGenshinCharacters, zzz: resourceCatalog("zzz"), wuwa: resourceCatalog("wuwa") };
const mockLibraries = new Map<string, {
  mods: typeof mockMods; categories: CategoryDto[]; plans: PresetDto[]; members: Map<number, number[]>; notes: Map<number, string>;
}>();
function activeCharacters(): CharacterSummary[] {
  return mockRosters[normalizeGame(mockConfig.active_game)];
}

function mockPresetDiff(id: number, name: string): PresetPreviewDto {
  const members = mockPresetMembers.get(id);
  if (!members || !mockPresets.some((p) => p.id === id && p.name === name)) {
    throw "预设已删除或已变更，请重新打开预设列表";
  }
  const wanted = new Set(members);
  const diff: PresetPreviewDto = { enable: [], disable: [], unchanged: [], missing: 0 };
  for (const mod of mockMods) {
    const included = wanted.delete(mod.id);
    if (!included && !mod.enabled) continue;
    const key = mod.character ?? (mod.path.includes("/Firefly/") ? "Firefly" : "Others");
    const character = activeCharacters().find((c) => c.internal_name === key)?.display_name
      ?? mockGenshinWeapons.find((w) => w.internal_name === key)?.display_name ?? key;
    const category = mockCategories.find((c) => c.id === mod.category_id)?.name ?? null;
    const items = !included ? diff.disable : mod.enabled ? diff.unchanged : diff.enable;
    items.push({ name: mod.name, character, category });
  }
  diff.missing = wanted.size;
  return diff;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    switch (cmd) {
      case "get_game_status":
        return { running: false } as T;
      case "list_games":
        return structuredClone(mockGames) as T;
      case "get_config":
        return structuredClone(mockConfig) as T;
      case "switch_game": {
        const game = String(args?.game ?? "");
        if (!isGameId(game)) throw `不支持的游戏：${game}`;
        if (mockConfig.active_game !== game) {
          mockLibraries.set(mockConfig.active_game, { mods: mockMods, categories: mockCategories, plans: mockPresets,
            members: mockPresetMembers, notes: mockPresetNotes });
          const next = mockLibraries.get(game);
          mockPaths.set(mockConfig.active_game, { game_exe: mockConfig.game_exe, mods_dir: mockConfig.mods_dir });
          mockConfig.active_game = game;
          mockCategories = next?.categories ?? (game === "genshin" ? mockGenshinCategories : [
            { id: 1, name: "装备", ord: 1, kind: "equipment", mod_count: 0 }, ...structuredClone(mockHsrCategories.slice(1, 5)),
          ]);
          mockMods = next?.mods ?? [];
          mockPresets = next?.plans ?? [];
          mockPresetMembers = next?.members ?? new Map();
          mockPresetNotes = next?.notes ?? new Map();
          mockConfig.library_root = game === "hsr" ? "C:/mock/Library" : "C:/mock/Games/" + game + "/Library";
          const saved = mockPaths.get(game);
          mockConfig.game_exe = saved?.game_exe ?? null;
          mockConfig.mods_dir = saved ? saved.mods_dir : mockConfig.library_root.replace(/\/Library$/, "/3DMigoto/Mods");
        }
        return structuredClone(mockConfig) as T;
      }
      case "get_characters": {
        const cid = args?.categoryId == null ? null : Number(args.categoryId);
        return structuredClone(activeCharacters()).map((c) => ({
          ...c,
          total: cid === null ? c.total : mockMods.filter((m) => m.category_id === cid).length,
          enabled: cid === null ? c.enabled : mockMods.filter((m) => m.category_id === cid && m.enabled).length,
        })) as T;
      }
      case "get_weapons": {
        const cid = args?.categoryId == null ? null : Number(args.categoryId);
        const base = mockConfig.active_game === "genshin" ? mockGenshinWeapons : [];
        const known = new Set(base.map((w) => w.internal_name));
        const out = base.map((w) => {
          const mods = mockMods.filter(
            (m) => m.character === w.internal_name && (cid === null || m.category_id === cid),
          );
          return {
            ...w,
            total: mods.length,
            enabled: mods.filter((m) => m.enabled).length,
          };
        });
        if (cid !== null) {
          const others = mockMods.filter((m) => m.category_id === cid && !known.has(m.character ?? ""));
          if (others.length) {
            out.push({
              internal_name: "others",
              display_name: "未归属武器 / 通用",
              image: null,
              total: others.length,
              enabled: others.filter((m) => m.enabled).length,
              weapon_type: null,
              rarity: null,
            });
          }
        }
        return structuredClone(out) as T;
      }
      case "list_mods": {
        const cid = args?.categoryId == null ? null : Number(args.categoryId);
        const list = cid === null
          ? mockMods.filter((m) => m.category_id === null)
          : mockMods.filter((m) => m.category_id === cid);
        return structuredClone(list) as T;
      }
      case "install_mod": {
        await new Promise((r) => setTimeout(r, 800));
        const p = String(args?.path ?? "");
        if (p.includes("locked") && args?.password == null)
          return { status: "needs_password" } as T;
        if (p.includes("locked") && args?.password !== "1234")
          return { status: "needs_password" } as T;
        return {
          status: "installed",
          mod_id: 99,
          name: p.split(/[\\/]/).pop()?.replace(/\.(zip|7z|rar)$/i, "") ?? "Mod",
          character: "Firefly",
          warnings: [],
        } as T;
      }
      case "connect_external_mod": {
        const p = String(args?.path ?? "C:/External/Linked Mod");
        const name = p.replaceAll("\\", "/").split("/").filter(Boolean).at(-1) ?? "Linked Mod";
        const id = Math.max(...mockMods.map((mod) => mod.id), 0) + 1;
        mockMods.push({
          id,
          name,
          enabled: false,
          installed_at: Math.floor(Date.now() / 1000),
          thumb: null,
          size_bytes: 0,
          file_count: 0,
          path: p,
          category_id: null,
          note: null,
          cover_image: null,
          storage_kind: "external",
          source_available: true,
        });
        return {
          status: "installed",
          mod_id: id,
          name,
          character: String(args?.character ?? "Others"),
          warnings: ["已连接外部源目录；断开连接不会删除原文件"],
        } as T;
      }
      case "uninstall_mod":
      case "list_recycled":
      case "restore_recycled":
      case "purge_recycled":
      case "list_mod_groups":
      case "edit_mod_group":
      case "review_library":
      case "apply_placement":
        return mockManagement(cmd, args ?? {}, mockConfig, mockMods) as T;
      case "set_mod_enabled": {
        const m = mockMods.find((x) => x.id === Number(args?.id));
        if (!m) throw "Mod 不存在";
        m.enabled = Boolean(args?.enabled);
        return undefined as T;
      }
      case "set_mod_variant": {
        const m = mockMods.find((x) => x.id === Number(args?.id));
        if (m) m.active_variant = args?.variant == null ? null : String(args.variant);
        return undefined as T;
      }
      case "list_plans":
      case "save_plan": {
        const edit = args?.edit as PlanEdit | undefined;
        if (edit) {
          const id = edit.original?.id ?? Math.max(0, ...mockPresets.map((p) => p.id)) + 1;
          const p = { id, name: edit.name, created_at: Math.floor(Date.now() / 1000) };
          const index = mockPresets.findIndex((x) => x.id === id);
          if (index >= 0) mockPresets.splice(index, 1);
          mockPresets.unshift(p);
          mockPresetNotes.set(id, edit.note);
          mockPresetMembers.set(id, [...edit.members.map((m) => m.id), ...edit.keep_missing].sort((a, b) => a - b));
        }
        return structuredClone(mockPresets.map((p) => ({ id: p.id, name: p.name, note: mockPresetNotes.get(p.id) ?? "",
          mod_ids: mockPresetMembers.get(p.id) ?? [] }))) as T;
      }
      case "apply_plan": {
        const action = args?.action as PlanAction;
        if (action.kind === "disable_all" && action.backup) await call("save_preset", { name: action.backup });
        const ids = new Set(action.kind === "apply" ? action.plan.mod_ids : []);
        let enabled = 0, disabled = 0;
        for (const m of mockMods) {
          const next = ids.has(m.id);
          if (m.enabled !== next) { if (next) enabled++; else disabled++; }
          m.enabled = next;
        }
        return { enabled, disabled } as T;
      }
      case "list_presets":
        return structuredClone(mockPresets) as T;
      case "preview_preset":
        return mockPresetDiff(Number(args?.id), String(args?.name)) as T;
      case "save_preset": {
        const name = String(args?.name ?? "").trim();
        if (!name) throw "预设名不能为空";
        const i = mockPresets.findIndex((x) => x.name === name);
        const id = mockPresets[i]?.id ?? Math.max(0, ...mockPresets.map((x) => x.id)) + 1;
        const p = { id, name, created_at: Math.floor(Date.now() / 1000) };
        if (i >= 0) mockPresets[i] = p;
        else mockPresets.push(p);
        mockPresetMembers.set(id, mockMods.filter((m) => m.enabled).map((m) => m.id));
        return structuredClone(p) as T;
      }
      case "apply_preset": {
        const id = Number(args?.id);
        const diff = mockPresetDiff(id, String(args?.name));
        const wanted = new Set(mockPresetMembers.get(id));
        for (const mod of mockMods) mod.enabled = wanted.has(mod.id);
        return { enabled: diff.enable.length, disabled: diff.disable.length } as T;
      }
      case "delete_preset": {
        const i = mockPresets.findIndex((x) => x.id === Number(args?.id));
        if (i >= 0) mockPresets.splice(i, 1);
        mockPresetMembers.delete(Number(args?.id));
        mockPresetNotes.delete(Number(args?.id));
        return undefined as T;
      }
      case "list_passwords":
        return structuredClone(mockPasswords) as T;
      case "add_password":
        mockPasswords.push(String(args?.value ?? ""));
        return undefined as T;
      case "remove_password": {
        const i = mockPasswords.indexOf(String(args?.value));
        if (i >= 0) mockPasswords.splice(i, 1);
        return undefined as T;
      }
      case "rename_mod": {
        const m = mockMods.find((x) => x.id === Number(args?.id));
        const n = String(args?.name ?? "").trim();
        if (!n) throw "名字不合法（不能为空，不能含 / \\，不能以空格或点结尾）";
        if (mockMods.some((x) => x.id !== m?.id && x.name === n)) throw `已存在同名 Mod：${n}`;
        if (m) m.name = n;
        return undefined as T;
      }
      case "reassign_mod": {
        const m = mockMods.find((x) => x.id === Number(args?.id));
        const c = String(args?.targetCharacter ?? "").trim();
        if (!c) throw "角色名称不合法";
        if (m) (m as any).character = c;
        return undefined as T;
      }
      case "set_auto_enable":
        mockConfig.auto_enable = Boolean(args?.enabled);
        return structuredClone(mockConfig) as T;
      case "set_warn_multiple_mods":
        mockConfig.warn_multiple_mods = Boolean(args?.enabled);
        return structuredClone(mockConfig) as T;
      case "set_theme":
        if (args?.theme !== undefined) mockConfig.theme = String(args.theme);
        if (args?.appearance === "glass" || args?.appearance === "classic") {
          mockConfig.appearance = args.appearance;
        }
        return structuredClone(mockConfig) as T;
      case "set_character_category_name": {
        const n = String(args?.name ?? "").trim();
        if (!n) throw "名称不能为空";
        mockConfig.character_category_name = n;
        return structuredClone(mockConfig) as T;
      }
      case "list_categories":
        return structuredClone([...mockCategories].sort((a, b) => a.ord - b.ord)) as T;
      case "create_category": {
        const n = String(args?.name ?? "").trim();
        if (!n) throw "分类名不能为空";
        if (mockCategories.some((c) => c.name === n)) throw `分类已存在：${n}`;
        const c = { id: Math.max(0, ...mockCategories.map((x) => x.id)) + 1, name: n, ord: Math.max(0, ...mockCategories.map((x) => x.ord)) + 1, kind: null, mod_count: 0 };
        mockCategories.push(c);
        return c.id as T;
      }
      case "rename_category": {
        const n = String(args?.name ?? "").trim();
        if (!n) throw "分类名不能为空";
        if (mockCategories.some((c) => c.name === n && c.id !== Number(args?.id))) throw `分类已存在：${n}`;
        const c = mockCategories.find((x) => x.id === Number(args?.id));
        if (!c) throw "分类不存在";
        c.name = n;
        return undefined as T;
      }
      case "delete_category": {
        const id = Number(args?.id);
        const i = mockCategories.findIndex((x) => x.id === id);
        if (i < 0) throw "分类不存在";
        mockCategories.splice(i, 1);
        for (const m of mockMods) if (m.category_id === id) m.category_id = null;
        return undefined as T;
      }
      case "move_category": {
        const id = Number(args?.id);
        const delta = Number(args?.delta);
        const sorted = [...mockCategories].sort((a, b) => a.ord - b.ord);
        const i = sorted.findIndex((x) => x.id === id);
        const j = i + delta;
        if (i >= 0 && j >= 0 && j < sorted.length) {
          const t = sorted[i].ord;
          sorted[i].ord = sorted[j].ord;
          sorted[j].ord = t;
        }
        return undefined as T;
      }
      case "set_mod_category": {
        const m = mockMods.find((x) => x.id === Number(args?.id));
        if (!m) throw "Mod 不存在";
        const cid = args?.categoryId == null ? null : Number(args.categoryId);
        if (cid !== null && !mockCategories.some((c) => c.id === cid)) throw "分类不存在";
        m.category_id = cid;
        for (const c of mockCategories)
          c.mod_count = mockMods.filter((x) => x.category_id === c.id).length;
        return undefined as T;
      }
      case "list_category_mods":
        return structuredClone(mockMods.filter((m) => m.category_id === Number(args?.categoryId))) as T;
      case "list_all_mods":
        return structuredClone(mockMods) as T;
      case "list_tags":
      case "edit_tags": {
        const context = args?.context as LibraryIdentity;
        if (context.game !== mockConfig.active_game || context.library_root !== mockConfig.library_root) {
          throw "游戏或仓库已切换，请重新打开标签";
        }
        return mockTagCatalog(context, args?.edit as TagEdit | undefined) as T;
      }
      case "list_mod_index":
        return structuredClone(mockMods.map((m) => ({
          id: m.id,
          installed_at: m.installed_at,
          name: m.name,
          character: (m as ModDto & { character?: string }).character ?? (m.path.includes("/Firefly/") ? "Firefly" : "Others"),
          category_id: m.category_id,
          enabled: m.enabled,
          is_favorite: m.is_favorite ?? false,
          storage_kind: m.storage_kind ?? "managed",
        }))) as T;
      case "list_uncategorized_mods":
        return [] as T;
      case "set_mod_note": {
        const m = mockMods.find((x) => x.id === Number(args?.id));
        if (m) m.note = (args?.note as string) || null;
        return undefined as T;
      }
      case "toggle_favorite_character": {
        const name = String(args?.internalName);
        const c = activeCharacters().find((x) => x.internal_name === name);
        if (c) {
          c.is_favorite = !c.is_favorite;
          return c.is_favorite as T;
        }
        return false as T;
      }
      case "toggle_favorite_mod": {
        const id = Number(args?.id);
        const m = mockMods.find((x) => x.id === id);
        if (m) {
          m.is_favorite = !m.is_favorite;
          return m.is_favorite as T;
        }
        return false as T;
      }
      case "reorder_mods": {
        const ids = (args?.ids as number[]) || [];
        for (let i = 0; i < ids.length; i++) {
          const m = mockMods.find((x) => x.id === ids[i]);
          if (m) m.sort_order = i;
        }
        return undefined as T;
      }
      case "read_log":
        return "2026-08-18T10:00:00 INFO LiquiMod starting\n2026-08-18T10:01:00 INFO installed mod 99" as T;
      case "choose_game_exe": {
        if (args?.game && args.game !== mockConfig.active_game) throw new Error("当前游戏已切换。");
        const p = String(args?.path ?? "");
        if (!p.toLowerCase().endsWith(".exe")) throw "请选择 .exe 可执行文件";
        mockConfig.game_exe = p;
        return structuredClone(mockConfig) as T;
      }
      case "choose_mods_dir":
        mockConfig.mods_dir = String(args?.path ?? "");
        return structuredClone(mockConfig) as T;
      case "add_mod_source": {
        const path = String(args?.path ?? "");
        if (path && !mockConfig.mod_sources.includes(path)) mockConfig.mod_sources.push(path);
        return structuredClone(mockConfig) as T;
      }
      case "remove_mod_source": {
        const path = String(args?.path ?? "");
        mockConfig.mod_sources = mockConfig.mod_sources.filter((source) => source !== path);
        return structuredClone(mockConfig) as T;
      }
      case "get_storage_info":
        return {
          storage_root: mockConfig.storage_root,
          library_root: mockConfig.library_root,
          previous_library_root: mockConfig.previous_library_root,
          files: 84,
          bytes: 24_691_356,
          available_bytes: 512_000_000_000,
          recommended_root: "D:/LiquiModData",
        } as T;
      case "migrate_storage": {
        const root = String(args?.targetRoot ?? "D:/LiquiModData").replace(/[\\/]+$/, "");
        mockConfig.previous_library_root = mockConfig.library_root;
        mockConfig.storage_root = root;
        mockConfig.library_root = `${root}/Library`;
        return {
          storage_root: root,
          library_root: mockConfig.library_root,
          copied_files: 84,
          copied_bytes: 24_691_356,
          managed_migoto_migrated: false,
          deployment_warning: null,
        } as T;
      }
      case "cleanup_previous_library":
        mockConfig.previous_library_root = null;
        return 24_691_356 as T;
      case "launch_game":
      case "launch_game_native":
      case "launch_official_launcher":
        throw "未配置游戏路径，请在设置中配置";
      case "inspect_3dmigoto_dir":
        return {
          root: String(args?.path ?? ""),
          ini_path: `${String(args?.path ?? "")}/d3dx.ini`,
          game_exe: "D:/Games/Star Rail/Game/StarRail.exe",
          loader_exe: `${String(args?.path ?? "")}/3DMigoto Loader.exe`,
          mods_dir: `${String(args?.path ?? "")}/Mods`,
        } as T;
      case "import_3dmigoto_dir":
        return {
          storage_root: "C:/mock",
          library_root: "C:/mock/Library",
          previous_library_root: null,
          mods_dir: `${String(args?.path ?? "")}/Mods`,
          auto_enable: false,
          warn_multiple_mods: true,
          theme: mockConfig.theme,
          appearance: mockConfig.appearance,
          character_category_name: "角色",
          game_exe: "D:/Games/Star Rail/Game/StarRail.exe",
          loader_exe: null,
        } as T;
      case "get_desktop_status":
        return { active: mockDesktop, warning: null } as T;
      case "set_desktop_options":
        mockDesktop = args?.options as DesktopOptions;
        return { active: mockDesktop, warning: null } as T;
      case "open_quick_window":
        window.open("/quick", "liquimod-quick", "popup,width=398,height=564");
        return undefined as T;
      case "show_main_window":
        window.opener?.focus();
        return undefined as T;
      case "quick_index": {
        const game = mockConfig.active_game as LibraryIdentity["game"];
        const context = { game, library_root: mockConfig.library_root };
        const entries = await call<ModIndexDto[]>("list_mod_index");
        return {
          ...context, display_name: mockGames.find((x) => x.id === game)?.display_name, ...cachedTheme(),
          configured: supportsRuntime(game), running: false, warn_multiple: mockConfig.warn_multiple_mods, tags: mockTagCatalog(context),
          mods: entries.map((m) => ({ ...m, source_available: true,
            label: activeCharacters().find((x) => x.internal_name === m.character)?.display_name ?? m.character })),
        } as T;
      }
      case "quick_preview":
        return mockMods.find((m) => m.id === (args?.target as ModRef).id)?.thumb as T;
      case "edit_key_alias":
        mockAliases.set(mockConfig.active_game + (args?.target as ModRef).id, (args?.item as KeyAlias).alias.trim());
        return undefined as T;
      case "scan_library_keys": {
        const mods = await call<(ModIndexDto & ModRef)[]>("list_mod_index");
        const rows = await Promise.all(mods.slice(0, 2).map(async (entry) => ({
          entry, enabled: entry.enabled, category_id: entry.category_id, storage_kind: entry.storage_kind,
          keys: await call<ModKeyBindingDto[]>("get_mod_keys", { id: entry.id }),
        })));
        return { rows, checked: mods.length, partial: 0, truncated: false } as T;
      }
      case "get_mod_keys":
        return [
          {
            alias: mockAliases.get(mockConfig.active_game + String(args?.id)) || null,
            section: "KeySwapHead",
            key: "VK_SHIFT VK_UP",
            formatted_key: "Shift + ↑",
            back: "VK_SHIFT VK_DOWN",
            formatted_back: "Shift + ↓",
            key_type: "cycle",
            variable: "$swaphead",
            steps: 3,
            comment: "发型切换",
          },
        ] as T;
      case "set_mod_custom_cover":
        return "data:image/jpeg;base64,mocknewthumb" as T;
      case "get_active_conflicts":
        return [] as T;
      case "get_active_variable_conflicts":
        return [] as T;
      case "get_character_image_data":
        return null as T;
      case "get_local_asset_version":
        return (mockAssetVersions.get(mockConfig.active_game) ?? null) as T;
      case "check_game_assets_update":
      case "sync_game_assets": {
        const game = normalizeGame(mockConfig.active_game);
        if (args?.game !== assetKeys[game]) throw new Error("当前游戏已切换。");
        const local = mockAssetVersions.get(game) ?? null;
        const version = "2026.08.18";
        if (cmd === "check_game_assets_update") {
          return { has_update: local !== version, remote_version: version, local_version: local } as T;
        }
        mockAssetVersions.set(game, version);
        return { success: true, message: "同步完成", version, downloaded_count: local ? 0 : 1, deleted_count: 0 } as T;
      }
      case "get_mod_images": {
        const cover = mockMods.find((m) => m.id === Number(args?.id))?.cover_image;
        return mockModImages(cover) as T;
      }
      case "set_mod_cover_from_internal":
      case "reset_mod_cover": {
        const mod = mockMods.find((m) => m.id === Number(args?.id));
        const path = cmd === "reset_mod_cover" ? null : String(args?.relativePath);
        const image = mockModImages(path).find((img) => img.is_cover);
        if (!mod || !image) throw "找不到示例 Mod 或图片";
        mod.cover_image = path;
        mod.thumb = image.data_url;
        return mod.thumb as T;
      }
      case "get_mod_cover_image":
        return "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1920' height='1080' viewBox='0 0 1920 1080'><rect fill='%236366f1' width='1920' height='1080'/><text fill='white' font-family='sans-serif' font-size='48' font-weight='bold' x='50%25' y='50%25' text-anchor='middle'>4K 高清原图封面 (1920x1080)</text></svg>" as T;
      case "rescan_library":
        return { added: 0, removed: 0 } as T;
      case "clean_cache":
        return 0 as T;
      case "get_diagnostic_status":
        return {
          helper_ready: true,
          game_configured: true,
          loader_configured: true,
          mods_dir_configured: true,
          checks: [
            { id: "library", label: "LiquiMod 仓库", state: "pass", detail: "目录可用", remediation: null },
            { id: "mods_dir", label: "3Dmigoto Mods 目录", state: "pass", detail: "目录可用", remediation: null },
            { id: "webview2", label: "WebView2 运行时", state: "pass", detail: "已检测到", remediation: null },
            { id: "vc_runtime", label: "Microsoft Visual C++ 运行库", state: "pass", detail: "已检测到", remediation: null },
            { id: "d3d11", label: "3Dmigoto d3d11.dll", state: "pass", detail: "已检测到", remediation: null },
            { id: "refresh_helper", label: "F10 热刷新助手", state: "pass", detail: "已就绪", remediation: null },
          ],
          filesystem: "NTFS",
          deploy_strategy: "NTFS 极速软链接模式",
          defender_command: "Add-MpPreference -ExclusionPath 'C:/mock/Library'",
        } as T;
      case "get_diagnostics_center":
        return {
          environment: {
            helper_ready: true,
            game_configured: true,
            loader_configured: true,
            mods_dir_configured: true,
            checks: [
              { id: "library", label: "LiquiMod 仓库", state: "pass", detail: "目录可用", remediation: null },
              { id: "mods_dir", label: "3Dmigoto Mods 目录", state: "pass", detail: "目录可用", remediation: null },
              { id: "webview2", label: "WebView2 运行时", state: "pass", detail: "已检测到", remediation: null },
              { id: "vc_runtime", label: "Microsoft Visual C++ 运行库", state: "pass", detail: "已检测到", remediation: null },
              { id: "d3d11", label: "3Dmigoto d3d11.dll", state: "pass", detail: "已检测到", remediation: null },
              { id: "refresh_helper", label: "F10 热刷新助手", state: "pass", detail: "已就绪", remediation: null },
            ],
            filesystem: "NTFS",
            deploy_strategy: "NTFS 极速软链接模式",
            defender_command: "Add-MpPreference -ExclusionPath 'C:/mock/Library'",
          },
          deployment: {
            configured: true,
            strategy: "NTFS 极速软链接模式",
            filesystem: "NTFS",
            deployment_root: "C:/mock/Game/Mods",
            total_mods: mockMods.length,
            enabled_mods: mockMods.filter((m) => m.enabled).length,
            healthy_mods: mockMods.length,
            attention_mods: 0,
            pending_operations: 0,
          },
          mods: mockMods.map((m) => ({
            id: m.id,
            character: "Firefly",
            name: m.name,
            enabled: m.enabled,
            storage_kind: m.storage_kind ?? "managed",
            source_available: m.source_available ?? true,
            source_path: `C:/mock/Library/mods/Firefly/${m.name}`,
            deployment_path: `C:/mock/Game/Mods/Firefly__${m.name}__${m.id}`,
            deployment_state: m.enabled ? "deployed" : "disabled",
            detail: m.enabled ? "数据库状态与磁盘 Junction 部署一致" : "Mod 已禁用，未检查到活动部署",
            remediation: m.enabled ? "无需处理；数据库状态与实际 Junction 一致。" : "无需处理；需要使用时从资源库启用此 Mod。",
          })),
          pending_operations: [],
          hash_conflicts: [],
          variable_conflicts: [],
        } as T;
      case "get_settings_status": {
        const { environment, deployment } = await call<DiagnosticsCenterDto>("get_diagnostics_center");
        return {
          game_id: mockConfig.active_game,
          library_root: mockConfig.library_root,
          game_path_available: Boolean(mockConfig.game_exe),
          junction_supported: Boolean(mockConfig.mods_dir),
          environment: { ...environment, game_configured: Boolean(mockConfig.game_exe), mods_dir_configured: Boolean(mockConfig.mods_dir) },
          deployment: { ...deployment, configured: Boolean(mockConfig.mods_dir) },
          unavailable_sources: [],
        } as T;
      }
      case "repair_deployment":
        return {
          attempted_mods: 0,
          repaired_mods: 0,
          remaining_attention: 0,
          pending_operations: 0,
        } as T;
      case "open_webview2_download":
        return undefined as T;
      case "auto_detect_game_exe":
        return null as T;
      case "switch_to_managed_migoto":
        mockConfig.mods_dir = `${mockConfig.library_root.replace(/\/Library$/, "")}/3DMigoto/Mods`;
        return structuredClone(mockConfig) as T;
      case "check_migoto_update":
        return {
          tag_name: mockReleases[normalizeGame(mockConfig.active_game)],
          name: "3DMigoto Mock Release",
          body: "Browser preview release",
          published_at: "2026-08-18T00:00:00Z",
          download_url: "https://example.invalid/liquimod-mock.zip",
          asset_name: "3DMigoto-mock.zip",
          size_bytes: 1024,
          package: gameCores[normalizeGame(mockConfig.active_game)],
        } as T;
      case "check_xxmi_update":
        return {
          tag_name: "v1.0.4",
          name: "XXMI Mock Release",
          body: "Browser preview release",
          published_at: "2026-08-18T00:00:00Z",
          download_url: "https://example.invalid/xxmi-mock.zip",
          asset_name: "XXMI-PACKAGE-v1.0.0.zip",
          size_bytes: 1024,
          package: "XXMI",
        } as T;
      case "get_core_package_status": {
        const game = normalizeGame(mockConfig.active_game);
        const core = gameCores[game];
        const version = mockCoreVersions.get(game + ":" + core) ?? ({ hsr: "2.4.2", genshin: "8.9.5", zzz: null, wuwa: null })[game];
        const root = mockConfig.library_root.replace(/\/Library$/, "/Packages/");
        return [
          { package: core, installed_version: version, package_dir: root + core, ready: !!version,
            missing_files: version ? [] : ["d3dx.ini", core === "WWMI" ? "Core/WWMI/WuWa-Model-Importer.ini" : "Core/" + core + "/main.ini"] },
          { package: "XXMI", installed_version: mockCoreVersions.get(game + ":XXMI") ?? "1.0.4", package_dir: root + "XXMI", ready: true, missing_files: [] },
        ] as T;
      }
      case "install_core_package": {
        const target = args?.target as CoreInstallTarget;
        if (target.game !== mockConfig.active_game || (target.package !== "XXMI" && target.package !== gameCores[normalizeGame(target.game)])) throw new Error("游戏与组件不匹配。");
        mockCoreVersions.set(`${target.game}:${target.package}`, target.tag.replace(/^v/i, ""));
        return structuredClone(mockConfig) as T;
      }
      case "install_migoto_update":
        mockConfig.migoto_version = String(args?.versionTag ?? "v1.0.0-mock");
        return structuredClone(mockConfig) as T;
      case "install_srmi_update":
      case "install_gimi_update":
      case "install_xxmi_update":
        return structuredClone(mockConfig) as T;
      case "migrate_mods_from_old_migoto":
        return { total_found: 0, migrated_count: 0, failed_count: 0, errors: [] } as T;
      case "set_work_mode":
        mockConfig.work_mode = args?.mode === "dev" ? "dev" : "play";
        return structuredClone(mockConfig) as T;
      case "set_injection_delay":
        mockConfig.injection_delay_ms = Math.max(0, Number(args?.delayMs ?? 0));
        return structuredClone(mockConfig) as T;
      case "set_github_token":
        mockConfig.github_token = String(args?.token ?? "");
        return structuredClone(mockConfig) as T;
      case "set_github_mirror":
        mockConfig.github_mirror = String(args?.mirror ?? "");
        return structuredClone(mockConfig) as T;
      default:
        return undefined as T;
    }
  }
  return invoke<T>(cmd, args);
}

export const api = {
  desktopStatus: () => call<DesktopStatus>("get_desktop_status"),
  setDesktopOptions: (options: DesktopOptions) => call<DesktopStatus>("set_desktop_options", { options }),
  openQuick: () => call<void>("open_quick_window"),
  showMain: () => call<void>("show_main_window"),
  quickIndex: () => call<QuickIndex>("quick_index"),
  quickPreview: (context: LibraryIdentity, target: ModRef) => call<string | null>("quick_preview", { context, target }),
  scanLibraryKeys: (context: LibraryIdentity) => call<KeyReport>("scan_library_keys", { context }),
  editKeyAlias: (context: LibraryIdentity, target: ModRef, item: KeyAlias) =>
    call<void>("edit_key_alias", { context, target, item }),
  getConfig: () => call<ConfigDto>("get_config"),
  listGames: () => call<GameInfoDto[]>("list_games"),
  switchGame: (game: string) => call<ConfigDto>("switch_game", { game }),
  chooseModsDir: (path: string) => call<ConfigDto>("choose_mods_dir", { path }),
  addModSource: (path: string) => call<ConfigDto>("add_mod_source", { path }),
  removeModSource: (path: string) => call<ConfigDto>("remove_mod_source", { path }),
  getStorageInfo: () => call<StorageInfoDto>("get_storage_info"),
  migrateStorage: (targetRoot: string) =>
    call<StorageMigrationDto>("migrate_storage", { targetRoot }),
  cleanupPreviousLibrary: () => call<number>("cleanup_previous_library"),
  getCharacters: (categoryId?: number | null) =>
    call<CharacterSummary[]>("get_characters", { categoryId: categoryId ?? null }),
  getWeapons: (categoryId?: number | null) =>
    call<WeaponSummary[]>("get_weapons", { categoryId: categoryId ?? null }),
  listMods: (character: string, categoryId?: number | null) =>
    call<ModDto[]>("list_mods", { character, categoryId: categoryId ?? null }),
  setModEnabled: (id: number, enabled: boolean, target?: { context: LibraryIdentity; entry: ModRef }) =>
    call<void>("set_mod_enabled", { id, enabled, ...(target ? { target } : {}) }),
  setModVariant: (id: number, variant: string | null) =>
    call<void>("set_mod_variant", { id, variant }),
  listImportDestinations: (context: ImportContext) =>
    call<[string, string][]>("list_import_destinations", { context }),
  // null 表示密码本未命中，需要用户提供密码后再分析。
  previewInstall: (context: ImportContext, path: string, password: string | null = null) =>
    call<ImportPreview | null>("preview_install", { context, path, password }),
  installMod: (path: string, character?: string | null, password?: string | null, review?: InstallReview) =>
    call<InstallResult>("install_mod", {
      path, character: character ?? null, password: password ?? null, ...(review && { review }),
    }),
  connectExternalMod: (path: string, character?: string | null) =>
    call<InstallResult>("connect_external_mod", { path, character: character ?? null }),
  uninstallMod: (id: number, target?: RemoveTarget) => call<void>("uninstall_mod", { id, ...(target && { target }) }),
  listRecycled: (context: LibraryIdentity) => call<BinItem[]>("list_recycled", { context }),
  restoreRecycled: (context: LibraryIdentity, token: string) => call<void>("restore_recycled", { context, token }),
  purgeRecycled: (context: LibraryIdentity, token: string, name: string) =>
    call<void>("purge_recycled", { context, token, name }),
  listGroups: (context: LibraryIdentity) => call<ModGroup[]>("list_mod_groups", { context }),
  editGroup: (context: LibraryIdentity, edit: GroupEdit) => call<ModGroup[]>("edit_mod_group", { context, edit }),
  reviewLibrary: (context: LibraryIdentity) => call<TidyReport>("review_library", { context }),
  applyPlacement: (context: LibraryIdentity, change: Placement) => call<void>("apply_placement", { context, change }),
  listPresets: () => call<PresetDto[]>("list_presets"),
  listPlans: (context: LibraryIdentity) => call<Plan[]>("list_plans", { context }),
  savePlan: (context: LibraryIdentity, edit: PlanEdit) => call<Plan[]>("save_plan", { context, edit }),
  exportPlan: (context: LibraryIdentity, plan: Plan) => call<boolean>("export_plan", { context, plan }),
  applyPlan: (context: LibraryIdentity, action: PlanAction, enabled: ModRef[]) =>
    call<ApplyResultDto>("apply_plan", { context, action, enabled }),
  previewPreset: (id: number, name: string) =>
    call<PresetPreviewDto>("preview_preset", { id, name }),
  savePreset: (name: string) => call<PresetDto>("save_preset", { name }),
  applyPreset: (id: number, name: string) =>
    call<ApplyResultDto>("apply_preset", { id, name }),
  deletePreset: (id: number, context?: LibraryIdentity, expected?: Plan) =>
    call<void>("delete_preset", { id, context, expected }),
  listPasswords: () => call<string[]>("list_passwords"),
  addPassword: (value: string) => call<void>("add_password", { value }),
  removePassword: (value: string) => call<void>("remove_password", { value }),
  renameMod: (id: number, name: string) => call<void>("rename_mod", { id, name }),
  reassignMod: (id: number, targetCharacter: string) =>
    call<void>("reassign_mod", { id, targetCharacter }),
  setAutoEnable: (enabled: boolean) => call<ConfigDto>("set_auto_enable", { enabled }),
  setWarnMultipleMods: (enabled: boolean) =>
    call<ConfigDto>("set_warn_multiple_mods", { enabled }),
  setTheme: (theme: string) => call<ConfigDto>("set_theme", { theme }),
  setAppearance: (appearance: Appearance) => call<ConfigDto>("set_theme", { appearance }),
  setCharacterCategoryName: (name: string) => call<ConfigDto>("set_character_category_name", { name }),
  listCategories: () => call<CategoryDto[]>("list_categories"),
  createCategory: (name: string) => call<number>("create_category", { name }),
  renameCategory: (id: number, name: string) => call<void>("rename_category", { id, name }),
  deleteCategory: (id: number) => call<void>("delete_category", { id }),
  moveCategory: (id: number, delta: number) => call<void>("move_category", { id, delta }),
  setModCategory: (id: number, categoryId: number | null) =>
    call<void>("set_mod_category", { id, categoryId }),
  listCategoryMods: (categoryId: number) => call<ModDto[]>("list_category_mods", { categoryId }),
  listAllMods: () => call<ModDto[]>("list_all_mods"),
  listModIndex: () => call<ModIndexDto[]>("list_mod_index"),
  listTags: (context: LibraryIdentity) => call<ModTag[]>("list_tags", { context }),
  editTags: (context: LibraryIdentity, edit: TagEdit) => call<ModTag[]>("edit_tags", { context, edit }),
  listUncategorizedMods: () => call<ModDto[]>("list_uncategorized_mods"),
  readLog: () => call<string>("read_log"),
  chooseGameExe: (path: string, game?: GameId) => call<ConfigDto>("choose_game_exe", { path, game }),
  getGameStatus: () => call<GameStatusDto>("get_game_status"),
  launchGame: () => call<LaunchResultDto>("launch_game"),
  launchGameNative: () => call<LaunchResultDto>("launch_game_native"),
  launchOfficialLauncher: () => call<LaunchResultDto>("launch_official_launcher"),
  inspect3dMigotoDir: (path: string) =>
    call<MigotoInfoDto>("inspect_3dmigoto_dir", { path }),
  import3dMigotoDir: (path: string) =>
    call<ConfigDto>("import_3dmigoto_dir", { path }),
  getModKeys: (id: number) => call<ModKeyBindingDto[]>("get_mod_keys", { id }),
  setModCustomCover: (id: number, imagePath: string) =>
    call<string | null>("set_mod_custom_cover", { id, imagePath }),
  getActiveConflicts: () => call<ConflictReportDto[]>("get_active_conflicts"),
  getActiveVariableConflicts: () => call<VariableConflictDto[]>("get_active_variable_conflicts"),
  openModFolder: (id: number) => call<void>("open_mod_folder", { id }),
  openPathInExplorer: (path: string) => call<void>("open_path_in_explorer", { path }),
  triggerRefreshGame: () => call<void>("trigger_refresh_game"),
  getModImages: (id: number) => call<ModImageDto[]>("get_mod_images", { id }),
  setModCoverFromInternal: (id: number, relativePath: string) =>
    call<string>("set_mod_cover_from_internal", { id, relativePath }),
  resetModCover: (id: number) => call<string | null>("reset_mod_cover", { id }),
  getModCoverImage: (id: number) => call<string | null>("get_mod_cover_image", { id }),
  rescanLibrary: () => call<RescanResultDto>("rescan_library"),
  cleanCache: () => call<number>("clean_cache"),
  getDiagnosticStatus: () => call<DiagnosticStatusDto>("get_diagnostic_status"),
  getDiagnosticsCenter: () => call<DiagnosticsCenterDto>("get_diagnostics_center"),
  getSettingsStatus: () => call<SettingsStatusDto>("get_settings_status"),
  repairDeployment: () => call<RepairDeploymentResultDto>("repair_deployment"),
  openWebView2Download: () => call<void>("open_webview2_download"),
  getLocalAssetVersion: () => call<string | null>("get_local_asset_version"),
  checkGameAssetsUpdate: (game = "Honkai") => call<AssetUpdateCheckResultDto>("check_game_assets_update", { game }),
  syncGameAssets: (game = "Honkai") => call<AssetSyncResultDto>("sync_game_assets", { game }),
  getCharacterImageData: (filename: string, game = "Honkai", kind?: string | null) =>
    call<string | null>("get_character_image_data", { filename, game, kind: kind ?? null }),
  setModNote: (id: number, note: string | null) =>
    call<void>("set_mod_note", { id, note }),
  toggleFavoriteCharacter: (internalName: string) =>
    call<boolean>("toggle_favorite_character", { internalName }),
  autoDetectGameExe: () => call<string | null>("auto_detect_game_exe"),
  initMigotoWorkspace: (targetDir: string) =>
    call<string>("init_migoto_workspace", { targetDir }),
  checkMigotoUpdate: () => call<MigotoReleaseInfoDto>("check_migoto_update"),
  checkXxmiUpdate: () => call<MigotoReleaseInfoDto>("check_xxmi_update"),
  getCorePackageStatus: () => call<CorePackageStatusDto[]>("get_core_package_status"),
  installCorePackage: (target: CoreInstallTarget) => call<ConfigDto>("install_core_package", { target }),
  installMigotoUpdate: (downloadUrl: string, versionTag?: string) =>
    call<ConfigDto>("install_migoto_update", { downloadUrl, versionTag: versionTag ?? null }),
  installSrmiUpdate: () => call<ConfigDto>("install_srmi_update"),
  installGimiUpdate: () => call<ConfigDto>("install_gimi_update"),
  installXxmiUpdate: () => call<ConfigDto>("install_xxmi_update"),
  switchToManagedMigoto: () => call<ConfigDto>("switch_to_managed_migoto"),
  migrateModsFromOldMigoto: (oldDir: string) =>
    call<MigrateResultDto>("migrate_mods_from_old_migoto", { oldDir }),
  setWorkMode: (mode: "play" | "dev") => call<ConfigDto>("set_work_mode", { mode }),
  setInjectionDelay: (delayMs: number) =>
    call<ConfigDto>("set_injection_delay", { delayMs }),
  toggleFavoriteMod: (id: number) => call<boolean>("toggle_favorite_mod", { id }),
  reorderMods: (ids: number[]) => call<void>("reorder_mods", { ids }),
  setGithubToken: (token: string) => call<ConfigDto>("set_github_token", { token }),
  setGithubMirror: (mirror: string) => call<ConfigDto>("set_github_mirror", { mirror }),
};

export interface MigotoDownloadProgressDto {
  stage: "downloading" | "extracting" | "completed" | "failed";
  percent: number;
  downloaded_bytes: number;
  total_bytes: number | null;
  message: string;
}

export interface MigrateResultDto {
  total_found: number;
  migrated_count: number;
  failed_count: number;
  errors: string[];
}

export interface AssetUpdateCheckResultDto {
  has_update: boolean;
  remote_version: string | null;
  local_version: string | null;
}

export interface AssetSyncProgressDto {
  stage: "checking" | "downloading" | "cleaning" | "completed" | "failed";
  percent: number;
  current_file: string | null;
  downloaded_count: number;
  total_count: number;
  message: string;
}

export interface AssetSyncResultDto {
  success: boolean;
  message: string;
  version: string;
  downloaded_count: number;
  deleted_count: number;
}

export interface RescanResultDto {
  added: number;
  removed: number;
}

export interface DiagnosticStatusDto {
  helper_ready: boolean;
  game_configured: boolean;
  loader_configured: boolean;
  mods_dir_configured: boolean;
  checks: DiagnosticCheckDto[];
  filesystem: string | null;
  deploy_strategy: string | null;
  defender_command: string | null;
}

export interface DiagnosticCheckDto {
  id: string;
  label: string;
  state: "pass" | "warn" | "fail" | "unknown";
  detail: string;
  remediation: string | null;
}

export type ModDeploymentState =
  | "disabled"
  | "deployed"
  | "missing"
  | "mismatched"
  | "unexpected"
  | "source_unavailable"
  | "unsupported"
  | "not_configured";

export interface DeploymentOverviewDto {
  configured: boolean;
  strategy: string | null;
  filesystem: string | null;
  deployment_root: string | null;
  total_mods: number;
  enabled_mods: number;
  healthy_mods: number;
  attention_mods: number;
  pending_operations: number;
}

export interface ModDiagnosticDto {
  id: number;
  character: string;
  name: string;
  enabled: boolean;
  storage_kind: "managed" | "external";
  source_available: boolean;
  source_path: string | null;
  deployment_path: string | null;
  deployment_state: ModDeploymentState;
  detail: string;
  remediation: string;
}

export interface PendingOperationDto {
  id: number;
  operation: string;
  payload: string;
  mod_id: number | null;
  target: string | null;
  detail: string;
}

export interface DiagnosticsCenterDto {
  environment: DiagnosticStatusDto;
  deployment: DeploymentOverviewDto;
  mods: ModDiagnosticDto[];
  pending_operations: PendingOperationDto[];
  hash_conflicts: ConflictReportDto[];
  variable_conflicts: VariableConflictDto[];
}

export interface SettingsStatusDto {
  game_id: string;
  library_root: string;
  game_path_available: boolean;
  junction_supported: boolean;
  environment: DiagnosticStatusDto;
  deployment: DeploymentOverviewDto;
  unavailable_sources: string[];
}

export interface RepairDeploymentResultDto {
  attempted_mods: number;
  repaired_mods: number;
  remaining_attention: number;
  pending_operations: number;
}

export type AssetKind = "character" | "weapon";

/// 静态立绘 URL（SvelteKit files.assets 指向 assets/ui）。
/// HSR：/hsr/images/<file>；原神：/genshin/images/{characters,weapons}/<file>。
export function portraitUrl(image: string, game = "hsr", kind: AssetKind = "character"): string {
  const id = normalizeGame(game);
  if (id === "zzz" || id === "wuwa") return "";
  if (normalizeGame(game) === "genshin") {
    const dir = kind === "weapon" ? "weapons" : "characters";
    return `/genshin/images/${dir}/${image}`;
  }
  return `/hsr/images/${image}`;
}

const characterImageCache = new Map<string, string>();
const pendingPortraits = new Map<string, Promise<string>>();
const imageRevision = writable(0);
export const portraitRevision = readonly(imageRevision);

function imageCacheKey(filename: string, game: string, kind: AssetKind): string {
  return `${normalizeGame(game)}:${kind}:${filename}`;
}

export async function resolveCharacterImage(
  filename: string,
  game = "Honkai",
  kind: AssetKind = "character",
): Promise<string> {
  const normalized = normalizeGame(game);
  if (!filename) return normalized === "hsr" ? "/hsr/images/Others.png" : "";
  const key = imageCacheKey(filename, normalized, kind);
  if (characterImageCache.has(key)) {
    return characterImageCache.get(key)!;
  }
  const existing = pendingPortraits.get(key);
  if (existing) return existing;

  const fallback = portraitUrl(filename, normalized, kind);
  const request = api.getCharacterImageData(
    filename,
    assetKeys[normalized],
    kind,
  ).then((data) => data || fallback, () => fallback);
  pendingPortraits.set(key, request);
  const url = await request;
  // 同步图鉴或切换游戏会清空缓存。旧请求不再拥有此键时不能回填或移除新请求。
  if (pendingPortraits.get(key) === request) {
    pendingPortraits.delete(key);
    characterImageCache.set(key, url);
  }
  return url;
}

export function getCachedCharacterImage(
  filename: string,
  game = "Honkai",
  kind: AssetKind = "character",
): string | null {
  if (!filename) return null;
  return characterImageCache.get(imageCacheKey(filename, game, kind)) || null;
}

export function clearCharacterImageCache(): void {
  characterImageCache.clear();
  pendingPortraits.clear();
  imageRevision.update((revision) => revision + 1);
}

export type CharacterSortOption = "default" | "name" | "mods" | "enabled" | "rarity";

/// 网格搜索与属性过滤（支持显示名、内部名、拼音 Keys 以及属性 Element 过滤）。
export function filterCharacters(
  list: CharacterSummary[],
  query: string,
  elementFilter?: string | null,
): CharacterSummary[] {
  const q = query.trim().toLowerCase();
  return list.filter((c) => {
    // 1. 属性过滤
    if (elementFilter && elementFilter !== "all") {
      if (!c.element || c.element.toLowerCase() !== elementFilter.toLowerCase()) {
        return false;
      }
    }
    // 2. 关键词与拼音检索
    if (!q) return true;
    return (
      c.display_name.toLowerCase().includes(q) ||
      c.internal_name.toLowerCase().includes(q) ||
      c.keys?.some((k) => k.toLowerCase().includes(q))
    );
  });
}

/// 角色多维排序（喜爱角色始终置顶优先）
export function sortCharacters(
  list: CharacterSummary[],
  sort: CharacterSortOption,
  ascending = true,
): CharacterSummary[] {
  const cloned = [...list];
  cloned.sort((a, b) => {
    // 1. 喜爱角色永远置顶
    const favA = a.is_favorite ? 1 : 0;
    const favB = b.is_favorite ? 1 : 0;
    if (favA !== favB) return favB - favA;

    // 2. 次级排序依据
    let diff = 0;
    switch (sort) {
      case "name":
        diff = a.display_name.localeCompare(b.display_name, "zh-CN");
        break;
      case "mods":
        diff = b.total - a.total; // 默认 Mod 数多的在前
        break;
      case "enabled":
        diff = b.enabled - a.enabled; // 已启用的在前
        break;
      case "rarity":
        diff = (b.rarity ?? 0) - (a.rarity ?? 0); // 5星在前
        break;
      case "default":
      default:
        return 0;
    }
    return ascending ? diff : -diff;
  });
  return cloned;
}


/// 武器图鉴搜索与类型筛选（匹配显示名、内部名、类型中文名）。
export function filterWeapons(
  list: WeaponSummary[],
  query: string,
  typeFilter?: string | null,
): WeaponSummary[] {
  const q = query.trim().toLowerCase();
  return list.filter((w) => {
    if (typeFilter && typeFilter !== "all") {
      if (!w.weapon_type || w.weapon_type.toLowerCase() !== typeFilter.toLowerCase()) {
        return false;
      }
    }
    if (!q) return true;
    return (
      w.display_name.toLowerCase().includes(q) ||
      w.internal_name.toLowerCase().includes(q) ||
      weaponTypeLabel(w.weapon_type).toLowerCase().includes(q)
    );
  });
}

/// 武器图鉴排序（默认保持后端顺序，未归属/通用卡片不参与星级排序前置）。
export function sortWeapons(
  list: WeaponSummary[],
  sort: CharacterSortOption,
  ascending = true,
): WeaponSummary[] {
  const cloned = [...list];
  if (sort === "default") return cloned;
  cloned.sort((a, b) => {
    let diff = 0;
    switch (sort) {
      case "name":
        diff = a.display_name.localeCompare(b.display_name, "zh-CN");
        break;
      case "mods":
        diff = b.total - a.total;
        break;
      case "enabled":
        diff = b.enabled - a.enabled;
        break;
      case "rarity":
        diff = (b.rarity ?? 0) - (a.rarity ?? 0);
        break;
      default:
        return 0;
    }
    return ascending ? diff : -diff;
  });
  return cloned;
}
