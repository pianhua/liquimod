use super::{asset_root_for, CharacterInfo, GameAdapter, WeaponInfo};
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::{Arc, OnceLock, RwLock};

const FIXED_CATEGORIES: [(&str, &str, i64); 5] = [
    ("weapon", "武器", 1),
    ("glider", "风之翼", 2),
    ("scene", "场景", 3),
    ("npc", "NPC", 4),
    ("other", "其他", 5),
];

#[derive(Deserialize)]
struct RawCharacter {
    #[serde(rename = "InternalName", default)]
    internal_name: String,
    #[serde(rename = "DisplayName", default)]
    display_name: String,
    #[serde(rename = "Image", default)]
    image: Option<String>,
    #[serde(rename = "Keys", default)]
    keys: Vec<String>,
    #[serde(rename = "Element", default)]
    element: Option<String>,
    #[serde(rename = "Rarity", default)]
    rarity: Option<u8>,
}

#[derive(Deserialize)]
struct RawWeapon {
    #[serde(rename = "InternalName", default)]
    internal_name: String,
    #[serde(rename = "DisplayName", default)]
    display_name: String,
    #[serde(rename = "Image", default)]
    image: Option<String>,
    #[serde(rename = "Keys", default)]
    keys: Vec<String>,
    #[serde(rename = "Type", default)]
    weapon_type: Option<String>,
    #[serde(rename = "Rarity", default)]
    rarity: Option<u8>,
}

/// 原神角色与武器清单（内嵌中文权威数据 + LocalAppData/便携数据根云端资产覆盖）。
pub struct Genshin {
    characters: RwLock<Arc<[CharacterInfo]>>,
    weapons: RwLock<Arc<[WeaponInfo]>>,
}

fn clean_text(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

fn normalize_element(value: Option<String>) -> Option<String> {
    clean_text(value.as_deref())
        .filter(|value| !value.eq_ignore_ascii_case("none") && !value.eq_ignore_ascii_case("null"))
}

fn normalize_weapon_type(value: Option<String>) -> Option<String> {
    clean_text(value.as_deref())
        .filter(|value| !value.eq_ignore_ascii_case("none") && !value.eq_ignore_ascii_case("null"))
}

fn normalize_rarity(value: Option<u8>) -> Option<u8> {
    value.filter(|rarity| *rarity > 0)
}

fn clean_keys(keys: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for key in keys {
        let key = key.trim().to_string();
        if key.is_empty() {
            continue;
        }
        if seen.insert(key.to_lowercase()) {
            out.push(key);
        }
    }
    out
}

fn merge_keys(base: &[String], extra: Vec<String>) -> Vec<String> {
    let mut out = base.to_vec();
    for key in clean_keys(extra) {
        if !out
            .iter()
            .any(|existing| existing.eq_ignore_ascii_case(&key))
        {
            out.push(key);
        }
    }
    out
}

fn is_pseudo_character(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "others" | "weapons" | "gliders"
    )
}

fn raw_character_to_info(raw: RawCharacter) -> Option<CharacterInfo> {
    let internal_name = raw.internal_name.trim().to_string();
    if internal_name.is_empty() || is_pseudo_character(&internal_name) {
        return None;
    }
    let image = clean_text(raw.image.as_deref())?;
    let display_name = clean_text(Some(&raw.display_name)).unwrap_or_else(|| internal_name.clone());
    Some(CharacterInfo {
        internal_name,
        display_name,
        image,
        keys: clean_keys(raw.keys),
        element: normalize_element(raw.element),
        rarity: normalize_rarity(raw.rarity),
    })
}

fn raw_weapon_to_info(raw: RawWeapon) -> Option<WeaponInfo> {
    let internal_name = raw.internal_name.trim().to_string();
    if internal_name.is_empty() || internal_name.eq_ignore_ascii_case("Others_Weapons") {
        return None;
    }
    let image = clean_text(raw.image.as_deref())?;
    let display_name = clean_text(Some(&raw.display_name)).unwrap_or_else(|| internal_name.clone());
    Some(WeaponInfo {
        internal_name,
        display_name,
        image,
        keys: clean_keys(raw.keys),
        weapon_type: normalize_weapon_type(raw.weapon_type),
        rarity: normalize_rarity(raw.rarity),
    })
}

fn merge_characters(vendored: &[CharacterInfo], remote: Vec<RawCharacter>) -> Vec<CharacterInfo> {
    let mut merged = Vec::new();
    let mut seen = HashSet::new();
    for raw in remote {
        let internal_name = raw.internal_name.trim().to_string();
        if internal_name.is_empty() || is_pseudo_character(&internal_name) {
            continue;
        }
        let key = internal_name.to_lowercase();
        if !seen.insert(key.clone()) {
            continue;
        }
        if let Some(v) = vendored
            .iter()
            .find(|character| character.internal_name.to_lowercase() == key)
        {
            merged.push(CharacterInfo {
                internal_name: v.internal_name.clone(),
                display_name: v.display_name.clone(),
                image: clean_text(raw.image.as_deref()).unwrap_or_else(|| v.image.clone()),
                keys: merge_keys(&v.keys, raw.keys),
                element: normalize_element(raw.element).or_else(|| v.element.clone()),
                rarity: normalize_rarity(raw.rarity).or(v.rarity),
            });
        } else if let Some(info) = raw_character_to_info(raw) {
            merged.push(info);
        }
    }
    for v in vendored {
        if !seen.contains(&v.internal_name.to_lowercase()) {
            merged.push(v.clone());
        }
    }
    merged
}

fn merge_weapons(vendored: &[WeaponInfo], remote: Vec<RawWeapon>) -> Vec<WeaponInfo> {
    let mut merged = Vec::new();
    let mut seen = HashSet::new();
    for raw in remote {
        let internal_name = raw.internal_name.trim().to_string();
        if internal_name.is_empty() || internal_name.eq_ignore_ascii_case("Others_Weapons") {
            continue;
        }
        let key = internal_name.to_lowercase();
        if !seen.insert(key.clone()) {
            continue;
        }
        if let Some(v) = vendored
            .iter()
            .find(|weapon| weapon.internal_name.to_lowercase() == key)
        {
            merged.push(WeaponInfo {
                internal_name: v.internal_name.clone(),
                display_name: v.display_name.clone(),
                image: clean_text(raw.image.as_deref()).unwrap_or_else(|| v.image.clone()),
                keys: merge_keys(&v.keys, raw.keys),
                weapon_type: normalize_weapon_type(raw.weapon_type)
                    .or_else(|| v.weapon_type.clone()),
                rarity: normalize_rarity(raw.rarity).or(v.rarity),
            });
        } else if let Some(info) = raw_weapon_to_info(raw) {
            merged.push(info);
        }
    }
    for v in vendored {
        if !seen.contains(&v.internal_name.to_lowercase()) {
            merged.push(v.clone());
        }
    }
    merged
}

impl Genshin {
    pub fn new() -> Self {
        let chars = Self::load_characters();
        let weapons = Self::load_weapons();
        Self {
            characters: RwLock::new(Arc::from(chars.into_boxed_slice())),
            weapons: RwLock::new(Arc::from(weapons.into_boxed_slice())),
        }
    }

    fn vendored_characters() -> Vec<CharacterInfo> {
        let raw: Vec<RawCharacter> =
            match serde_json::from_str(include_str!("../../assets/genshin/characters.json")) {
                Ok(raw) => raw,
                Err(error) => {
                    tracing::error!("failed to parse bundled Genshin character data: {error}");
                    Vec::new()
                }
            };
        raw.into_iter().filter_map(raw_character_to_info).collect()
    }

    fn vendored_weapons() -> Vec<WeaponInfo> {
        let raw: Vec<RawWeapon> =
            match serde_json::from_str(include_str!("../../assets/genshin/weapons.json")) {
                Ok(raw) => raw,
                Err(error) => {
                    tracing::error!("failed to parse bundled Genshin weapon data: {error}");
                    Vec::new()
                }
            };
        raw.into_iter().filter_map(raw_weapon_to_info).collect()
    }

    fn load_characters() -> Vec<CharacterInfo> {
        let vendored = Self::vendored_characters();
        let custom_file = asset_root_for("genshin")
            .join("Genshin")
            .join("characters.json");
        if let Ok(content) = std::fs::read_to_string(&custom_file) {
            if let Ok(raw) = serde_json::from_str::<Vec<RawCharacter>>(&content) {
                if !raw.is_empty() {
                    return merge_characters(&vendored, raw);
                }
            }
        }
        vendored
    }

    fn load_weapons() -> Vec<WeaponInfo> {
        let vendored = Self::vendored_weapons();
        let custom_file = asset_root_for("genshin")
            .join("Genshin")
            .join("weapons.json");
        if let Ok(content) = std::fs::read_to_string(&custom_file) {
            if let Ok(raw) = serde_json::from_str::<Vec<RawWeapon>>(&content) {
                if !raw.is_empty() {
                    return merge_weapons(&vendored, raw);
                }
            }
        }
        vendored
    }

    pub fn reload(&self) {
        let characters = Self::load_characters();
        if let Ok(mut guard) = self.characters.write() {
            *guard = Arc::from(characters.into_boxed_slice());
        }
        let weapons = Self::load_weapons();
        if let Ok(mut guard) = self.weapons.write() {
            *guard = Arc::from(weapons.into_boxed_slice());
        }
    }

    /// 设置便携数据根下的云端资产目录；应用迁移或切换数据根后调用并 reload。
    pub fn set_asset_root(root: std::path::PathBuf) {
        super::set_asset_root_for("genshin", root);
    }

    pub fn shared() -> &'static Genshin {
        static INSTANCE: OnceLock<Genshin> = OnceLock::new();
        INSTANCE.get_or_init(Genshin::new)
    }
}

impl Default for Genshin {
    fn default() -> Self {
        Self::new()
    }
}

impl GameAdapter for Genshin {
    fn id(&self) -> &'static str {
        "genshin"
    }
    fn display_name(&self) -> &'static str {
        "原神"
    }
    fn characters(&self) -> Arc<[CharacterInfo]> {
        match self.characters.read() {
            Ok(guard) => guard.clone(),
            Err(poisoned) => {
                tracing::error!("Genshin character data lock poisoned; using recovered snapshot");
                poisoned.into_inner().clone()
            }
        }
    }
    fn weapons(&self) -> Arc<[WeaponInfo]> {
        match self.weapons.read() {
            Ok(guard) => guard.clone(),
            Err(poisoned) => {
                tracing::error!("Genshin weapon data lock poisoned; using recovered snapshot");
                poisoned.into_inner().clone()
            }
        }
    }
    fn process_names(&self) -> &'static [&'static str] {
        &["genshinimpact.exe", "yuanshen.exe"]
    }
    fn default_target_hint(&self) -> &'static str {
        "GenshinImpact.exe"
    }
    fn asset_key(&self) -> &'static str {
        "Genshin"
    }
    fn fixed_categories(&self) -> &'static [super::FixedCategoryDef] {
        &FIXED_CATEGORIES
    }
    fn core_package_name(&self) -> &'static str {
        "GIMI"
    }
    fn core_include(&self) -> &'static str {
        "Core\\GIMI\\main.ini"
    }
    fn category_kind_for_target(&self, target: &str) -> Option<&'static str> {
        if self
            .characters()
            .iter()
            .any(|character| character.internal_name == target)
        {
            return None;
        }
        if self
            .weapons()
            .iter()
            .any(|weapon| weapon.internal_name == target)
        {
            return Some("weapon");
        }
        match target.to_ascii_lowercase().as_str() {
            "weapon" | "weapons" | "others_weapons" => Some("weapon"),
            "glider" | "gliders" => Some("glider"),
            "npc" => Some("npc"),
            "scene" => Some("scene"),
            _ => Some("other"),
        }
    }
    fn reload(&self) {
        Genshin::reload(self);
    }
}

#[cfg(test)]
mod tests {
    use super::super::GameAdapter;
    use super::*;
    use std::collections::HashSet;
    use std::path::Path;

    #[test]
    fn parses_full_genshin_roster_and_weapons() {
        let genshin = Genshin::new();
        assert_eq!(genshin.id(), "genshin");
        let chars = genshin.characters();
        assert_eq!(chars.len(), 128, "expected full Genshin roster");
        let weapons = genshin.weapons();
        assert_eq!(weapons.len(), 182, "expected Genshin weapon codex");

        let mut internal_names = HashSet::new();
        for c in chars.iter() {
            assert!(!c.internal_name.is_empty());
            assert!(!c.display_name.is_empty());
            assert!(!c.image.is_empty());
            assert!(!c.internal_name.contains(['/', '\\']));
            assert!(
                internal_names.insert(c.internal_name.clone()),
                "duplicate internal name {}",
                c.internal_name
            );
            assert!(
                c.keys.iter().any(|k| k == &c.display_name),
                "missing Chinese alias for {}",
                c.internal_name
            );
            assert!(!c.image.contains(['/', '\\']));
        }

        let mut weapon_names = HashSet::new();
        for w in weapons.iter() {
            assert!(!w.internal_name.is_empty());
            assert!(!w.display_name.is_empty());
            assert!(!w.image.is_empty());
            assert_ne!(w.internal_name, "Others_Weapons");
            assert!(
                weapon_names.insert(w.internal_name.clone()),
                "duplicate weapon {}",
                w.internal_name
            );
            assert!(!w.image.contains(['/', '\\']));
        }
        assert!(weapon_names.is_disjoint(&internal_names));
    }

    #[test]
    fn fills_known_data_gaps_without_inventing_paimon_combat_fields() {
        let genshin = Genshin::new();
        let chars = genshin.characters();
        let find = |name: &str| {
            chars
                .iter()
                .find(|c| c.internal_name == name)
                .unwrap_or_else(|| panic!("missing {name}"))
        };

        let furina = find("Furina");
        assert_eq!(furina.display_name, "芙宁娜");
        assert_eq!(furina.element.as_deref(), Some("Hydro"));
        assert_eq!(furina.rarity, Some(5));
        assert!(furina.keys.iter().any(|k| k == "focalors"));

        let charlotte = find("Charlotte");
        assert_eq!(charlotte.rarity, Some(4));
        assert_eq!(charlotte.element.as_deref(), Some("Cryo"));

        let navia = find("Navia");
        assert_eq!(navia.rarity, Some(5));
        assert_eq!(navia.element.as_deref(), Some("Geo"));

        let paimon = find("Paimon");
        assert_eq!(paimon.display_name, "派蒙");
        assert_eq!(paimon.element, None);
        assert_eq!(paimon.rarity, None);
        assert_eq!(paimon.keys, vec!["派蒙".to_string()]);

        let weapons = genshin.weapons();
        let catch = weapons
            .iter()
            .find(|w| w.internal_name == "The Catch")
            .unwrap();
        assert_eq!(catch.display_name, "「渔获」");
        assert_eq!(catch.weapon_type.as_deref(), Some("Polearm"));
        assert_eq!(catch.rarity, Some(4));
        let homa = weapons
            .iter()
            .find(|w| w.internal_name == "Staff of Homa")
            .unwrap();
        assert_eq!(homa.display_name, "护摩之杖");
        assert_eq!(homa.weapon_type.as_deref(), Some("Polearm"));
        assert_eq!(homa.rarity, Some(5));
        let uraku = weapons
            .iter()
            .find(|w| w.internal_name == "Uraku Misugiri")
            .unwrap();
        assert!(uraku.image.ends_with(".webp"));
    }

    #[test]
    fn every_vendored_character_and_weapon_image_exists_on_disk() {
        let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/ui/genshin/images");
        let raw_chars: Vec<RawCharacter> =
            serde_json::from_str(include_str!("../../assets/genshin/characters.json")).unwrap();
        for c in raw_chars {
            let image = c.image.expect("character image");
            assert!(
                base.join("characters").join(&image).is_file(),
                "missing character image {image}"
            );
        }
        let raw_weapons: Vec<RawWeapon> =
            serde_json::from_str(include_str!("../../assets/genshin/weapons.json")).unwrap();
        for w in raw_weapons {
            let image = w.image.expect("weapon image");
            assert!(
                base.join("weapons").join(&image).is_file(),
                "missing weapon image {image}"
            );
        }
    }

    #[test]
    fn smart_merge_preserves_chinese_names_and_appends_new_entries() {
        let vendored = Genshin::vendored_characters();
        let remote = vec![
            RawCharacter {
                internal_name: "Furina".into(),
                display_name: "Furina".into(),
                image: Some("Furina_Cloud.png".into()),
                keys: vec!["furina".into(), "focalors".into()],
                element: Some("Hydro".into()),
                rarity: Some(5),
            },
            RawCharacter {
                internal_name: "FutureHero".into(),
                display_name: "FutureHero".into(),
                image: Some("FutureHero.png".into()),
                keys: vec!["futurehero".into()],
                element: Some("Pyro".into()),
                rarity: Some(5),
            },
            RawCharacter {
                internal_name: "Weapons".into(),
                display_name: "武器".into(),
                image: None,
                keys: vec![],
                element: None,
                rarity: None,
            },
        ];
        let merged = merge_characters(&vendored, remote);
        assert_eq!(merged.len(), vendored.len() + 1);
        let furina = merged.iter().find(|c| c.internal_name == "Furina").unwrap();
        assert_eq!(furina.display_name, "芙宁娜");
        assert_eq!(furina.image, "Furina_Cloud.png");
        assert!(furina.keys.iter().any(|k| k == "furina"));
        assert!(furina.keys.iter().any(|k| k == "focalors"));
        assert!(merged.iter().any(|c| c.internal_name == "FutureHero"));
        assert!(!merged.iter().any(|c| c.internal_name == "Weapons"));

        let vendored_weapons = Genshin::vendored_weapons();
        let remote_weapons = vec![
            RawWeapon {
                internal_name: "The Catch".into(),
                display_name: "The Catch".into(),
                image: None,
                keys: vec!["thecatch".into()],
                weapon_type: Some("Polearm".into()),
                rarity: Some(4),
            },
            RawWeapon {
                internal_name: "Others_Weapons".into(),
                display_name: "Other Weapons".into(),
                image: None,
                keys: vec![],
                weapon_type: Some("None".into()),
                rarity: Some(6),
            },
        ];
        let weapons = merge_weapons(&vendored_weapons, remote_weapons);
        assert_eq!(weapons.len(), vendored_weapons.len());
        let catch = weapons
            .iter()
            .find(|w| w.internal_name == "The Catch")
            .unwrap();
        assert_eq!(catch.display_name, "「渔获」");
        assert_eq!(catch.image, "The_Catch.png");
    }

    #[test]
    fn category_mapping_and_metadata_match_genshin_domain() {
        let genshin = Genshin::new();
        assert_eq!(genshin.asset_key(), "Genshin");
        assert_eq!(genshin.core_package_name(), "GIMI");
        assert_eq!(genshin.core_include(), "Core\\GIMI\\main.ini");
        assert_eq!(
            genshin.process_names(),
            &["genshinimpact.exe", "yuanshen.exe"]
        );
        assert_eq!(
            genshin.fixed_categories(),
            &[
                ("weapon", "武器", 1),
                ("glider", "风之翼", 2),
                ("scene", "场景", 3),
                ("npc", "NPC", 4),
                ("other", "其他", 5),
            ]
        );
        assert_eq!(genshin.category_kind_for_target("Furina"), None);
        assert_eq!(
            genshin.category_kind_for_target("Staff of Homa"),
            Some("weapon")
        );
        assert_eq!(genshin.category_kind_for_target("weapon"), Some("weapon"));
        assert_eq!(genshin.category_kind_for_target("Weapons"), Some("weapon"));
        assert_eq!(genshin.category_kind_for_target("gliders"), Some("glider"));
        assert_eq!(genshin.category_kind_for_target("npc"), Some("npc"));
        assert_eq!(genshin.category_kind_for_target("scene"), Some("scene"));
        assert_eq!(
            genshin.category_kind_for_target("Odds and Ends"),
            Some("other")
        );
    }
}
