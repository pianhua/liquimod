//! 使用内置离线词库的游戏。游戏核心与图鉴数据源独立配置。
use super::{CharacterInfo, FixedCategoryDef, GameAdapter};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, RwLock};

const CATEGORIES: &[FixedCategoryDef] = &[
    ("equipment", "装备", 1),
    ("portrait", "立绘", 2),
    ("scene", "场景", 3),
    ("npc", "NPC", 4),
    ("other", "其他", 5),
];

#[derive(Deserialize)]
struct Character {
    internal_name: String,
    display_name: String,
    element: Option<String>,
    rarity: Option<u8>,
    keys: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Asset {
    internal_name: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    image: String,
    #[serde(default)]
    keys: Vec<String>,
    element: Option<String>,
    rarity: Option<u8>,
}

/// 区分云端图鉴标识与用户仓库中的持久名称，不能按模糊别名重命名已有目录。
fn library_id(id: &str, asset: &str) -> String {
    let key = asset.to_ascii_lowercase();
    match (id, key.as_str()) {
        ("zzz", "jane") => "janedoe",
        ("zzz", "astra") => "astrayao",
        ("zzz", "silver soldier - anby" | "ssanby") => "silversoldieranby",
        ("zzz", "komanomanato") => "manato",
        ("zzz", "velinaairgid") => "velina",
        ("zzz", "normahollowell") => "norma",
        ("wuwa", "luuk") => "luukherssen",
        _ => return key,
    }
    .to_owned()
}

fn asset_rows(path: &Path) -> Vec<Asset> {
    let Ok(meta) = path.symlink_metadata() else {
        return Vec::new();
    };
    if !meta.is_file() || meta.len() > 2 * 1024 * 1024 {
        return Vec::new();
    }
    std::fs::read(path)
        .ok()
        .and_then(|data| serde_json::from_slice(&data).ok())
        .unwrap_or_default()
}

fn valid_image(name: &str) -> bool {
    crate::paths::is_valid_segment(name)
        && Path::new(name)
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| {
                matches!(
                    s.to_ascii_lowercase().as_str(),
                    "png" | "jpg" | "jpeg" | "webp"
                )
            })
}

fn merge_assets(id: &str, bundled: &[CharacterInfo], root: &Path) -> Arc<[CharacterInfo]> {
    let mut characters = bundled.to_vec();
    let index: HashMap<_, _> = characters
        .iter()
        .enumerate()
        .map(|(idx, c)| (c.internal_name.to_ascii_lowercase(), idx))
        .collect();
    let localized: HashMap<_, _> = asset_rows(&root.join("Languages/zh-cn/characters.json"))
        .into_iter()
        .map(|c| (c.internal_name.to_ascii_lowercase(), c.display_name))
        .collect();
    let mut seen = HashSet::new();
    for asset in asset_rows(&root.join("characters.json"))
        .into_iter()
        .take(512)
    {
        let key = library_id(id, &asset.internal_name);
        if !crate::paths::is_valid_segment(&asset.internal_name)
            || asset.internal_name.len() > 96
            || ["others", "weapons", "gliders"].contains(&key.as_str())
            || CATEGORIES.iter().any(|(kind, _, _)| *kind == key)
            || !seen.insert(key.clone())
        {
            continue;
        }
        let entry = if let Some(&idx) = index.get(&key) {
            &mut characters[idx]
        } else {
            // 跳过上游仅占位、尚无属性的条目。
            let Some(element) = asset
                .element
                .as_ref()
                .filter(|v| !v.is_empty() && v.len() < 32)
            else {
                continue;
            };
            let display_name = localized.get(&key).unwrap_or(&asset.display_name).trim();
            if display_name.is_empty()
                || display_name.len() > 96
                || display_name.chars().any(char::is_control)
            {
                continue;
            }
            characters.push(CharacterInfo {
                internal_name: asset.internal_name.clone(),
                display_name: display_name.to_owned(),
                image: String::new(),
                keys: Vec::new(),
                element: Some(element.clone()),
                rarity: asset.rarity.filter(|r| (1..=5).contains(r)),
            });
            characters.last_mut().unwrap()
        };
        if valid_image(&asset.image) {
            entry.image = asset.image;
        }
        for alias in [asset.internal_name, asset.display_name]
            .into_iter()
            .chain(asset.keys.into_iter().take(32))
        {
            let name = alias.trim();
            if name.chars().count() >= 2
                && name.len() <= 96
                && !name.chars().any(char::is_control)
                && !entry.internal_name.eq_ignore_ascii_case(name)
                && entry.display_name != name
                && !entry.keys.iter().any(|k| k.eq_ignore_ascii_case(name))
            {
                entry.keys.push(name.to_owned());
            }
        }
    }
    characters.into()
}

pub(super) struct Resources {
    id: &'static str,
    name: &'static str,
    processes: &'static [&'static str],
    core: crate::migoto_sync::PackageKind,
    bundled: Arc<[CharacterInfo]>,
    characters: RwLock<Arc<[CharacterInfo]>>,
}

impl Resources {
    pub fn zzz() -> Self {
        Self::new(
            "zzz",
            "绝区零",
            &["zenlesszonezero.exe"],
            crate::migoto_sync::PackageKind::Zzmi,
            include_str!("../../assets/zzz/characters.json"),
        )
    }
    pub fn wuwa() -> Self {
        Self::new(
            "wuwa",
            "鸣潮",
            &[
                "client-win64-shipping.exe",
                "wuthering waves.exe",
                "wutheringwaves.exe",
            ],
            crate::migoto_sync::PackageKind::Wwmi,
            include_str!("../../assets/wuwa/characters.json"),
        )
    }
    fn new(
        id: &'static str,
        name: &'static str,
        processes: &'static [&'static str],
        core: crate::migoto_sync::PackageKind,
        raw: &str,
    ) -> Self {
        let source: Vec<Character> =
            serde_json::from_str(raw).expect("invalid bundled resource catalog");
        let bundled: Arc<[CharacterInfo]> = source
            .into_iter()
            .map(|c| CharacterInfo {
                internal_name: c.internal_name,
                display_name: c.display_name,
                keys: c.keys,
                element: c.element,
                image: String::new(),
                rarity: c.rarity,
            })
            .collect();
        Self {
            id,
            name,
            processes,
            core,
            characters: RwLock::new(bundled.clone()),
            bundled,
        }
    }
}

impl GameAdapter for Resources {
    fn id(&self) -> &'static str {
        self.id
    }
    fn display_name(&self) -> &'static str {
        self.name
    }
    fn characters(&self) -> Arc<[CharacterInfo]> {
        self.characters
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
    fn process_names(&self) -> &'static [&'static str] {
        self.processes
    }
    fn default_target_hint(&self) -> &'static str {
        self.processes[0]
    }
    fn asset_key(&self) -> &'static str {
        match self.core {
            crate::migoto_sync::PackageKind::Zzmi => "ZZZ",
            crate::migoto_sync::PackageKind::Wwmi => "WuWa",
            _ => self.id,
        }
    }
    fn fixed_categories(&self) -> &'static [FixedCategoryDef] {
        CATEGORIES
    }
    fn core_package_name(&self) -> &'static str {
        self.core.name()
    }
    fn core_include(&self) -> &'static str {
        self.core
            .core_include()
            .expect("game package must provide an entry point")
    }
    fn category_kind_for_target(&self, target: &str) -> Option<&'static str> {
        if self.characters().iter().any(|c| c.internal_name == target) {
            return None;
        }
        Some(
            CATEGORIES
                .iter()
                .find(|(kind, _, _)| *kind == target)
                .map_or("other", |c| c.0),
        )
    }
    fn reload(&self) {
        let root = super::asset_root_for(self.id).join(self.asset_key());
        let next = merge_assets(self.id, &self.bundled, &root);
        *self.characters.write().unwrap_or_else(|e| e.into_inner()) = next;
    }
}

#[cfg(test)]
mod tests {
    use super::super::{
        adapter,
        matching::{Evidence, Matcher},
        supports_runtime,
    };
    use std::collections::HashSet;
    #[test]
    fn resource_game_catalogs_use_safe_unique_folders() {
        for (game, min) in [("zzz", 72), ("wuwa", 60)] {
            let g = adapter(game);
            assert_eq!(g.id(), game);
            assert!(supports_runtime(game));
            assert_eq!(
                g.core_package_name(),
                if game == "zzz" { "ZZMI" } else { "WWMI" }
            );
            assert!(g.core_include().contains(g.core_package_name()));
            assert!(g.process_names().contains(&g.default_target_hint()));
            assert!(g.characters().len() >= min);
            let mut names = HashSet::new();
            for c in g.characters().iter() {
                assert!(crate::paths::is_valid_segment(&c.internal_name));
                assert!(!c.display_name.is_empty());
                assert!(names.insert(c.internal_name.to_ascii_lowercase()));
                assert_eq!(g.category_kind_for_target(&c.internal_name), None);
                let mut matcher = Matcher::new(g).unwrap();
                matcher.record(Evidence::Name, &c.internal_name);
                assert_eq!(
                    matcher.finish().first().map(|m| &m.target),
                    Some(&c.internal_name)
                );
            }
            assert_eq!(g.category_kind_for_target("equipment"), Some("equipment"));
        }
        assert!(!supports_runtime("unknown"));
    }
    #[test]
    fn synchronized_catalog_preserves_local_ids_and_rejects_invalid_rows() {
        use super::*;
        let source = Resources::zzz();
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let zh = root.join("Languages/zh-cn");
        std::fs::create_dir_all(&zh).unwrap();
        std::fs::write(root.join("characters.json"), r#"[
            {"InternalName":"Jane","Image":"Jane.png","DisplayName":"Jane Doe","Keys":["Agent Jane"],"Element":"Physical"},
            {"InternalName":"JANE","Image":"Duplicate.png"},
            {"InternalName":"Silver Soldier - Anby","Image":"SSAnby.webp","DisplayName":"Soldier 0 Anby"},
            {"InternalName":"Nicole","Image":"../bad.png"},
            {"InternalName":"Astra","Image":"invalid.exe"},
            {"InternalName":"Visitor","DisplayName":"Visitor","Element":"Ether","Image":"visitor.webp","Rarity":5},
            {"InternalName":"Others","Element":"None","DisplayName":"Other"},
            {"InternalName":"../escape","DisplayName":"Escape","Element":"Ice"},
            {"InternalName":"Future","DisplayName":"Future","Element":""}
        ]"#).unwrap();
        std::fs::write(
            zh.join("characters.json"),
            r#"[{"InternalName":"Visitor","DisplayName":"访客"}]"#,
        )
        .unwrap();
        let merged = merge_assets("zzz", &source.bundled, root);
        assert_eq!(merged.len(), source.bundled.len() + 1);
        let get = |id: &str| merged.iter().find(|c| c.internal_name == id).unwrap();
        assert_eq!(get("JaneDoe").display_name, "简");
        assert_eq!(get("JaneDoe").image, "Jane.png");
        assert!(get("JaneDoe").keys.iter().any(|k| k == "Agent Jane"));
        assert_eq!(get("SilverSoldierAnby").image, "SSAnby.webp");
        assert!(get("Nicole").image.is_empty() && get("AstraYao").image.is_empty());
        assert_eq!(get("Visitor").display_name, "访客");
        assert_eq!(get("Visitor").rarity, Some(5));
        std::fs::write(root.join("characters.json"), "bad").unwrap();
        assert_eq!(merge_assets("zzz", &source.bundled, root), source.bundled);
    }

    #[test]
    fn upstream_ids_keep_the_same_directories_across_catalog_updates() {
        for (id, remote, local) in [
            ("zzz", "Jane", "JaneDoe"),
            ("zzz", "Astra", "AstraYao"),
            ("zzz", "Silver Soldier - Anby", "SilverSoldierAnby"),
            ("zzz", "KomanoManato", "Manato"),
            ("zzz", "NormaHollowell", "Norma"),
            ("zzz", "VelinaAirgid", "Velina"),
            ("wuwa", "Luuk", "LuukHerssen"),
            ("wuwa", "Xiangliyao", "XiangliYao"),
        ] {
            assert_eq!(super::library_id(id, remote), local.to_ascii_lowercase());
            assert!(adapter(id)
                .characters()
                .iter()
                .any(|c| c.internal_name == local));
        }
    }

    #[test]
    fn import_preview_uses_only_the_selected_game() {
        for (game, sample, wanted) in [
            ("zzz", "星见雅_皮肤", "Miyabi"),
            ("zzz", "EllenJoe_Beach", "Ellen"),
            ("wuwa", "守岸人_外观", "Shorekeeper"),
            ("wuwa", "Fleurdelys_Skin", "Cartethyia"),
            ("wuwa", "秧秧玄翎_hd", "YangyangXuanling"),
            ("wuwa", "Qing Xiao recolor", "Qingxiao"),
            ("zzz", "EldredaSunbringer_Dress", "Eldreda"),
            ("zzz", "SSAnby_V2", "SilverSoldierAnby"),
        ] {
            let mut matcher = Matcher::new(adapter(game)).unwrap();
            matcher.record(Evidence::Name, sample);
            assert_eq!(matcher.finish()[0].target, wanted);
            let other = if game == "zzz" { "wuwa" } else { "zzz" };
            let mut different = Matcher::new(adapter(other)).unwrap();
            different.record(Evidence::Name, sample);
            assert!(different.finish().is_empty());
        }
    }
}
