use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

pub mod genshin;
pub mod hsr;
pub(crate) mod matching;
mod resources;

/// 只显式开放经过支持的运行组件，未知标识不能继承默认游戏的权限。
pub fn supports_runtime(id: &str) -> bool {
    matches!(id, "hsr" | "genshin" | "zzz" | "wuwa")
}

pub type FixedCategoryDef = (&'static str, &'static str, i64);

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct CharacterInfo {
    pub internal_name: String,
    pub display_name: String,
    pub image: String,
    #[serde(default)]
    pub keys: Vec<String>,
    pub element: Option<String>,
    pub rarity: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct WeaponInfo {
    pub internal_name: String,
    pub display_name: String,
    pub image: String,
    #[serde(default)]
    pub keys: Vec<String>,
    pub weapon_type: Option<String>,
    pub rarity: Option<u8>,
}

pub trait GameAdapter: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn characters(&self) -> Arc<[CharacterInfo]>;
    /// 武器图鉴；当前仅原神实现，其它游戏默认空列表。
    fn weapons(&self) -> Arc<[WeaponInfo]> {
        Arc::from(Vec::<WeaponInfo>::new())
    }
    /// 游戏主进程可执行文件名（小写，含 .exe）。
    fn process_names(&self) -> &'static [&'static str];
    /// 默认目标程序特征名
    fn default_target_hint(&self) -> &'static str;
    /// 云端资产目录键（如 Honkai / Genshin）。
    fn asset_key(&self) -> &'static str;
    /// 数据库固定分类定义 (kind, 显示名, 排序)。
    fn fixed_categories(&self) -> &'static [FixedCategoryDef];
    /// 当前游戏的 3DMigoto 核心套件名称。
    fn core_package_name(&self) -> &'static str;
    /// d3dx.ini 中应包含的核心入口（如 Core\\GIMI\\main.ini）。
    fn core_include(&self) -> &'static str;
    /// 将安装目标/分类标识映射到固定分类 kind；已知角色返回 None（角色虚拟类）。
    fn category_kind_for_target(&self, target: &str) -> Option<&'static str>;
    /// 热重载云端资产数据。
    fn reload(&self);
}

pub use GameAdapter as Game;

pub struct GameRegistry {
    adapters: Vec<Box<dyn GameAdapter>>,
}

impl GameRegistry {
    pub fn global() -> &'static GameRegistry {
        static REGISTRY: OnceLock<GameRegistry> = OnceLock::new();
        REGISTRY.get_or_init(|| Self {
            adapters: vec![
                Box::new(hsr::Hsr::new()),
                Box::new(genshin::Genshin::new()),
                Box::new(resources::Resources::zzz()),
                Box::new(resources::Resources::wuwa()),
            ],
        })
    }

    pub fn list(&self) -> Vec<(&'static str, &'static str)> {
        self.adapters
            .iter()
            .map(|a| (a.id(), a.display_name()))
            .collect()
    }

    pub fn get(&self, id: &str) -> Option<&(dyn GameAdapter + 'static)> {
        self.adapters
            .iter()
            .find(|a| a.id() == id)
            .map(|b| b.as_ref())
    }

    pub fn default_game(&self) -> &(dyn GameAdapter + 'static) {
        self.adapters[0].as_ref()
    }
}

/// 按游戏 id 取全局适配器；未知 id 回退默认游戏（调用方应在切换入口做显式校验）。
pub fn adapter(id: &str) -> &'static (dyn GameAdapter + 'static) {
    let registry = GameRegistry::global();
    registry.get(id).unwrap_or_else(|| registry.default_game())
}

fn asset_root_overrides() -> &'static RwLock<HashMap<String, PathBuf>> {
    static ROOTS: OnceLock<RwLock<HashMap<String, PathBuf>>> = OnceLock::new();
    ROOTS.get_or_init(|| RwLock::new(HashMap::new()))
}

/// 设置指定游戏的云端资产同步根目录（其下为 Honkai / Genshin）。
pub fn set_asset_root_for(game_id: &str, root: PathBuf) {
    if let Ok(mut guard) = asset_root_overrides().write() {
        guard.insert(game_id.to_string(), root);
    }
}

/// 读取指定游戏的云端资产根目录；未设置时回退到程序目录旁的 GameAssets。
pub fn asset_root_for(game_id: &str) -> PathBuf {
    if let Some(root) = asset_root_overrides()
        .read()
        .ok()
        .and_then(|guard| guard.get(game_id).cloned())
    {
        return root;
    }
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("GameAssets")
}

const MAX_DEPTH: usize = 8;
pub(crate) const MAX_FILE_BYTES: u64 = 256 * 1024;
pub(crate) const MAX_TOTAL_BYTES: usize = 4 * 1024 * 1024;

fn score_target(
    corpus: &str,
    internal: &str,
    display: &str,
    image: &str,
    keys: &[String],
) -> usize {
    let stem = Path::new(image)
        .file_stem()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    let mut candidates = vec![internal.to_lowercase(), display.to_lowercase(), stem];
    for k in keys {
        candidates.push(k.to_lowercase());
    }

    let mut score = 0usize;
    for needle in candidates {
        if needle.chars().count() < 2 {
            continue;
        }
        score += corpus.matches(&needle).count();
    }
    score
}

/// 从解压目录内容推断角色或武器：合并 ini/txt/json 文本与全部文件名作为语料，
/// 统计每个条目的内部名 / 显示名 / 关键字 / 图片文件名stem 的小写命中次数，取最高者。
/// 角色优先于武器，命中次数相同时取清单中先出现的条目。
pub fn infer_character(dir: &Path, game: &dyn Game) -> Option<String> {
    let mut corpus = String::new();
    let mut budget = MAX_TOTAL_BYTES;
    collect_text(dir, 0, &mut budget, &mut corpus);
    let mut best: Option<(usize, String)> = None;
    let chars = game.characters();
    for c in chars.iter() {
        let score = score_target(
            &corpus,
            &c.internal_name,
            &c.display_name,
            &c.image,
            &c.keys,
        );
        if score > 0
            && best
                .as_ref()
                .is_none_or(|(best_score, _)| score > *best_score)
        {
            best = Some((score, c.internal_name.clone()));
        }
    }
    let weapons = game.weapons();
    for w in weapons.iter() {
        let score = score_target(
            &corpus,
            &w.internal_name,
            &w.display_name,
            &w.image,
            &w.keys,
        );
        if score > 0
            && best
                .as_ref()
                .is_none_or(|(best_score, _)| score > *best_score)
        {
            best = Some((score, w.internal_name.clone()));
        }
    }
    best.map(|(_, name)| name)
}

fn collect_text(dir: &Path, depth: usize, budget: &mut usize, out: &mut String) {
    if depth > MAX_DEPTH || *budget == 0 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if *budget == 0 {
            break;
        }
        out.push_str(&entry.file_name().to_string_lossy().to_lowercase());
        out.push('\n');
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            collect_text(&path, depth + 1, budget, out);
        } else if meta.is_file()
            && meta.len() <= MAX_FILE_BYTES
            && matches!(
                path.extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.to_lowercase())
                    .as_deref(),
                Some("ini" | "txt" | "json")
            )
        {
            if let Ok(bytes) = fs::read(&path) {
                *budget = budget.saturating_sub(bytes.len());
                out.push_str(&String::from_utf8_lossy(&bytes).to_lowercase());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_game() -> &'static crate::games::hsr::Hsr {
        crate::games::hsr::Hsr::shared()
    }

    #[test]
    fn infers_character_from_ini_mentions() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("mod.ini"),
            "[Constants]\n; Firefly costume swap\nglobal $firefly = 1\n",
        )
        .unwrap();
        assert_eq!(
            infer_character(tmp.path(), fixture_game()),
            Some("Firefly".to_string())
        );
    }

    #[test]
    fn infers_from_folder_names_when_no_ini_match() {
        let tmp = tempfile::tempdir().unwrap();
        let sub = tmp.path().join("Acheron_HD_Textures");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("readme.txt"), b"no hints here").unwrap();
        assert_eq!(
            infer_character(tmp.path(), fixture_game()),
            Some("Acheron".to_string())
        );
    }

    #[test]
    fn returns_none_without_hints() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("mod.ini"), "[Constants]\nglobal $x = 1\n").unwrap();
        assert_eq!(infer_character(tmp.path(), fixture_game()), None);
    }

    #[test]
    fn most_mentioned_character_wins() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(
            tmp.path().join("mod.ini"),
            "; acheron acheron acheron\n; blade\n",
        )
        .unwrap();
        assert_eq!(
            infer_character(tmp.path(), fixture_game()),
            Some("Acheron".to_string())
        );
    }

    #[test]
    fn tie_prefers_earlier_character_in_game_order() {
        let tmp = tempfile::tempdir().unwrap();
        let chars = fixture_game().characters();
        let first = &chars[0].internal_name;
        let second = &chars[1].internal_name;
        std::fs::write(
            tmp.path().join("mod.ini"),
            format!("; {} {}\n", second.to_lowercase(), first.to_lowercase()),
        )
        .unwrap();
        assert_eq!(
            infer_character(tmp.path(), fixture_game()),
            Some(first.clone())
        );
    }

    #[test]
    fn infers_genshin_character_and_weapon() {
        let genshin = crate::games::genshin::Genshin::shared();
        let dir = tempfile::tempdir().unwrap();
        let char_dir = dir.path().join("furina_mod");
        std::fs::create_dir_all(&char_dir).unwrap();
        std::fs::write(
            char_dir.join("mod.ini"),
            "; Furina costume\n; 芙宁娜 礼服\n",
        )
        .unwrap();
        assert_eq!(
            infer_character(&char_dir, genshin),
            Some("Furina".to_string())
        );

        let weapon_dir = dir.path().join("homa_mod");
        std::fs::create_dir_all(&weapon_dir).unwrap();
        std::fs::write(weapon_dir.join("mod.ini"), "; Staff of Homa weapon skin\n").unwrap();
        assert_eq!(
            infer_character(&weapon_dir, genshin),
            Some("Staff of Homa".to_string())
        );

        let normalised = dir.path().join("catch_mod");
        std::fs::create_dir_all(&normalised).unwrap();
        std::fs::write(
            normalised.join("mod.ini"),
            "; thecatch texture replacement\n",
        )
        .unwrap();
        assert_eq!(
            infer_character(&normalised, genshin),
            Some("The Catch".to_string())
        );
    }

    #[test]
    fn game_registry_lists_and_retrieves_adapters() {
        let reg = GameRegistry::global();
        let list = reg.list();
        assert!(list.len() >= 2);
        assert_eq!(list[0].0, "hsr");
        assert_eq!(list[1].0, "genshin");
        assert_eq!(list[1].1, "原神");

        let hsr = reg.get("hsr").unwrap();
        assert_eq!(hsr.display_name(), "崩坏：星穹铁道");
        assert!(!hsr.characters().is_empty());

        let genshin = reg.get("genshin").unwrap();
        assert_eq!(genshin.display_name(), "原神");
        assert_eq!(genshin.asset_key(), "Genshin");
        assert!(genshin.characters().len() > 100);
        assert!(!genshin.weapons().is_empty());
        assert_eq!(genshin.core_package_name(), "GIMI");
    }
}
