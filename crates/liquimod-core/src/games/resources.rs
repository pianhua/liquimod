//! 仅管理资源的游戏。内置的是离线识别词库，不提供加载器、核心或启动路径。
use super::{CharacterInfo, FixedCategoryDef, GameAdapter};
use serde::Deserialize;
use std::sync::Arc;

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
    keys: Vec<String>,
}

pub(super) struct Resources {
    id: &'static str,
    name: &'static str,
    processes: &'static [&'static str],
    characters: Arc<[CharacterInfo]>,
}

impl Resources {
    pub fn zzz() -> Self {
        Self::new(
            "zzz",
            "绝区零",
            &["zenlesszonezero.exe"],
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
            include_str!("../../assets/wuwa/characters.json"),
        )
    }
    fn new(
        id: &'static str,
        name: &'static str,
        processes: &'static [&'static str],
        raw: &str,
    ) -> Self {
        let source: Vec<Character> =
            serde_json::from_str(raw).expect("invalid bundled resource catalog");
        let characters = source
            .into_iter()
            .map(|c| CharacterInfo {
                internal_name: c.internal_name,
                display_name: c.display_name,
                keys: c.keys,
                element: c.element,
                image: String::new(),
                rarity: None,
            })
            .collect();
        Self {
            id,
            name,
            processes,
            characters,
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
        self.characters.clone()
    }
    fn process_names(&self) -> &'static [&'static str] {
        self.processes
    }
    fn default_target_hint(&self) -> &'static str {
        ""
    }
    fn asset_key(&self) -> &'static str {
        self.id
    }
    fn fixed_categories(&self) -> &'static [FixedCategoryDef] {
        CATEGORIES
    }
    fn core_package_name(&self) -> &'static str {
        ""
    }
    fn core_include(&self) -> &'static str {
        ""
    }
    fn category_kind_for_target(&self, target: &str) -> Option<&'static str> {
        if self.characters.iter().any(|c| c.internal_name == target) {
            return None;
        }
        Some(
            CATEGORIES
                .iter()
                .find(|(kind, _, _)| *kind == target)
                .map_or("other", |c| c.0),
        )
    }
    fn reload(&self) {}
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
        for (game, min) in [("zzz", 60), ("wuwa", 45)] {
            let g = adapter(game);
            assert_eq!(g.id(), game);
            assert!(!supports_runtime(game));
            assert!(g.core_package_name().is_empty());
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
    fn import_preview_uses_only_the_selected_game() {
        for (game, sample, wanted) in [
            ("zzz", "星见雅_皮肤", "Miyabi"),
            ("zzz", "EllenJoe_Beach", "Ellen"),
            ("wuwa", "守岸人_外观", "Shorekeeper"),
            ("wuwa", "Fleurdelys_Skin", "Cartethyia"),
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
