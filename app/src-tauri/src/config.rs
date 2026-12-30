use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

static SAVE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
static TEMP_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    #[default]
    Classic,
    Glass,
}

// 旧版及未知风格只回退外观，保留路径和其他偏好。IPC 参数仍按枚举严格校验。
fn deserialize_appearance<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Appearance, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

fn default_theme() -> String {
    "auto".into()
}
fn default_character_category_name() -> String {
    "角色".into()
}
fn default_work_mode() -> String {
    "play".into()
}
fn default_injection_delay_ms() -> u64 {
    0
}
fn default_warn_multiple_mods() -> bool {
    true
}
fn default_active_game() -> String {
    "hsr".into()
}

/// 单个游戏的独立配置档案。主题、多 Mod 风险提示和 GitHub 配置属于全局设置，不在此处。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GameProfile {
    pub library_root: PathBuf,
    #[serde(default)]
    pub storage_migrated: bool,
    #[serde(default)]
    pub previous_library_root: Option<PathBuf>,
    #[serde(default)]
    pub mods_dir: Option<PathBuf>,
    #[serde(default)]
    pub mod_sources: Vec<PathBuf>,
    #[serde(default)]
    pub auto_enable: bool,
    #[serde(default = "default_character_category_name")]
    pub character_category_name: String,
    #[serde(default)]
    pub game_exe: Option<PathBuf>,
    #[serde(default)]
    pub loader_exe: Option<PathBuf>,
    #[serde(default)]
    pub favorite_characters: Vec<String>,
    #[serde(default = "default_work_mode")]
    pub work_mode: String,
    #[serde(default = "default_injection_delay_ms")]
    pub injection_delay_ms: u64,
    #[serde(default)]
    pub migoto_version: Option<String>,
}

impl GameProfile {
    /// 崩铁沿用旧数据根，其余受支持的游戏使用独立子目录。
    pub fn for_game(base_root: &Path, game_id: &str) -> Self {
        let data_root = Config::game_data_root(base_root, game_id);
        Self {
            library_root: data_root.join("Library"),
            storage_migrated: false,
            previous_library_root: None,
            mods_dir: liquimod_core::games::supports_runtime(game_id)
                .then(|| data_root.join("3DMigoto").join("Mods")),
            mod_sources: Vec::new(),
            auto_enable: false,
            character_category_name: default_character_category_name(),
            game_exe: None,
            loader_exe: None,
            favorite_characters: Vec::new(),
            work_mode: default_work_mode(),
            injection_delay_ms: default_injection_delay_ms(),
            migoto_version: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Config {
    pub library_root: PathBuf,
    #[serde(default = "default_active_game")]
    pub active_game: String,
    /// 非当前游戏的档案；当前游戏的字段由顶层镜像保存。
    #[serde(default)]
    pub game_profiles: BTreeMap<String, GameProfile>,
    #[serde(default)]
    pub previous_library_root: Option<PathBuf>,
    /// 已在设置中显式迁移过仓库；重启时不再把自定义仓库强制回迁到程序目录。
    #[serde(default)]
    pub storage_migrated: bool,
    pub mods_dir: Option<PathBuf>,
    /// 外部 Mod 源根目录；不会复制或接管源文件。
    #[serde(default)]
    pub mod_sources: Vec<PathBuf>,
    #[serde(default)]
    pub auto_enable: bool,
    #[serde(default = "default_warn_multiple_mods")]
    pub warn_multiple_mods: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default, deserialize_with = "deserialize_appearance")]
    pub appearance: Appearance,
    #[serde(default = "default_character_category_name")]
    pub character_category_name: String,
    #[serde(default)]
    pub game_exe: Option<PathBuf>,
    #[serde(default)]
    pub loader_exe: Option<PathBuf>,
    #[serde(default)]
    pub favorite_characters: Vec<String>,
    #[serde(default = "default_work_mode")]
    pub work_mode: String,
    #[serde(default = "default_injection_delay_ms")]
    pub injection_delay_ms: u64,
    #[serde(default)]
    pub github_token: String,
    #[serde(default)]
    pub desktop: crate::desktop::DesktopOptions,
    #[serde(default)]
    pub github_mirror: String,
    #[serde(default)]
    pub migoto_version: Option<String>,
}

impl Config {
    /// 便携应用根目录。发布包中即为 XXMI Launcher.exe 所在目录。
    pub fn app_root() -> PathBuf {
        std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(Path::to_path_buf))
            .unwrap_or_else(|| PathBuf::from("."))
    }

    /// 便携配置路径：<应用根目录>/config/config.json。
    pub fn config_path() -> PathBuf {
        Self::app_root().join("config").join("config.json")
    }

    /// 旧版本配置路径，仅在首次启动迁移时读取。
    pub fn legacy_config_path() -> Option<PathBuf> {
        let path = dirs::config_dir()?.join("LiquiMod").join("config.json");
        (path != Self::config_path()).then_some(path)
    }

    /// 日志始终写入便携应用根目录，避免首次迁移前继续产生 C 盘日志。
    pub fn log_dir() -> PathBuf {
        Self::preferred_data_root().join("Logs")
    }

    pub fn is_supported_game(game_id: &str) -> bool {
        liquimod_core::games::GameRegistry::global()
            .get(game_id)
            .is_some()
    }

    /// 指定游戏在应用便携根下的数据根目录。
    pub fn game_data_root(base_root: &Path, game_id: &str) -> PathBuf {
        match game_id {
            "genshin" | "zzz" | "wuwa" => base_root.join("Games").join(game_id),
            _ => base_root.to_path_buf(),
        }
    }

    /// 从顶层活跃字段提取当前游戏档案快照。
    pub fn snapshot_profile(&self) -> GameProfile {
        GameProfile {
            library_root: self.library_root.clone(),
            storage_migrated: self.storage_migrated,
            previous_library_root: self.previous_library_root.clone(),
            mods_dir: self.mods_dir.clone(),
            mod_sources: self.mod_sources.clone(),
            auto_enable: self.auto_enable,
            character_category_name: self.character_category_name.clone(),
            game_exe: self.game_exe.clone(),
            loader_exe: self.loader_exe.clone(),
            favorite_characters: self.favorite_characters.clone(),
            work_mode: self.work_mode.clone(),
            injection_delay_ms: self.injection_delay_ms,
            migoto_version: self.migoto_version.clone(),
        }
    }

    /// 把游戏档案写回顶层活跃字段；全局设置保持不变。
    pub fn apply_profile(&mut self, profile: &GameProfile) {
        self.library_root = profile.library_root.clone();
        self.storage_migrated = profile.storage_migrated;
        self.previous_library_root = profile.previous_library_root.clone();
        self.mods_dir = profile.mods_dir.clone();
        self.mod_sources = profile.mod_sources.clone();
        self.auto_enable = profile.auto_enable;
        self.character_category_name = profile.character_category_name.clone();
        self.game_exe = profile.game_exe.clone();
        self.loader_exe = profile.loader_exe.clone();
        self.favorite_characters = profile.favorite_characters.clone();
        self.work_mode = profile.work_mode.clone();
        self.injection_delay_ms = profile.injection_delay_ms;
        self.migoto_version = profile.migoto_version.clone();
    }

    /// 切换当前游戏：保存旧档案快照，并加载或生成目标游戏的独立档案。
    pub fn switch_active_game(&mut self, target: &str, base_root: &Path) -> Result<(), String> {
        if !Self::is_supported_game(target) {
            return Err(format!("不支持的游戏：{target}"));
        }
        if self.active_game == target {
            return Ok(());
        }
        let previous_profile = self.snapshot_profile();
        let previous_active = self.active_game.clone();
        self.game_profiles.insert(previous_active, previous_profile);
        let next_profile = self
            .game_profiles
            .remove(target)
            .unwrap_or_else(|| GameProfile::for_game(base_root, target));
        self.active_game = target.to_string();
        self.apply_profile(&next_profile);
        self.normalize();
        Ok(())
    }

    fn normalize(&mut self) {
        if !Self::is_supported_game(&self.active_game) {
            self.active_game = default_active_game();
        }
        let active = self.active_game.clone();
        self.game_profiles.remove(&active);
        // 原资源档案没有工作区。只补齐本游戏的托管路径，不自动启用已有 Mod。
        if matches!(self.active_game.as_str(), "zzz" | "wuwa") {
            if self.mods_dir.is_none() {
                self.auto_enable = false;
            }
            self.mods_dir = Some(self.managed_mods_dir());
            self.loader_exe = None;
        } else if !self.has_runtime() {
            self.mods_dir = None;
            self.loader_exe = None;
            self.game_exe = None;
            self.migoto_version = None;
            self.auto_enable = false;
            self.work_mode = default_work_mode();
        }
    }

    pub fn has_runtime(&self) -> bool {
        liquimod_core::games::supports_runtime(&self.active_game)
    }

    /// 比较已存在的最近父目录，防止大小写或 Junction 别名把新仓库放进另一游戏的库。
    pub fn check_library_location(&self, base: &Path, candidate: &Path) -> Result<(), String> {
        let comparable = |path: &Path| -> Result<PathBuf, String> {
            if !path.is_absolute()
                || path
                    .components()
                    .any(|p| p == std::path::Component::ParentDir)
            {
                return Err("仓库路径必须为完整的绝对路径".into());
            }
            let resolved = path
                .ancestors()
                .find_map(|p| {
                    p.canonicalize()
                        .ok()
                        .and_then(|base| path.strip_prefix(p).ok().map(|tail| base.join(tail)))
                })
                .unwrap_or_else(|| path.to_path_buf());
            #[cfg(windows)]
            let resolved =
                PathBuf::from(resolved.to_string_lossy().replace('/', "\\").to_lowercase());
            Ok(resolved)
        };
        let target = comparable(candidate)?;
        let overlaps = |a: &Path, b: &Path| a.starts_with(b) || b.starts_with(a);
        let inside_workspace = |library: &Path, other: &Path| -> Result<bool, String> {
            let Some(root) = other.parent() else {
                return Ok(false);
            };
            for folder in ["3DMigoto", "Packages"] {
                let workspace = comparable(&root.join(folder))?;
                if overlaps(library, &workspace) {
                    return Ok(true);
                }
            }
            Ok(false)
        };
        for (game, name) in liquimod_core::games::GameRegistry::global().list() {
            if game == self.active_game {
                continue;
            }
            let other = self.game_profiles.get(game);
            let default = Self::game_data_root(base, game).join("Library");
            // 始终保留其他游戏默认仓库的位置，即使对应档案尚未创建。
            for path in std::iter::once(&default)
                .chain(other.map(|p| &p.library_root))
                .chain(other.and_then(|p| p.previous_library_root.as_ref()))
            {
                let other = comparable(path)?;
                // 兄弟仓库也会共用父目录中的运行组件和部署目录。
                if overlaps(&target, &other)
                    || target.parent() == other.parent()
                    || inside_workspace(&target, &other)?
                    || inside_workspace(&other, &target)?
                {
                    return Err(format!(
                        "所选目录与《{name}》仓库重叠，请为每个游戏使用独立目录"
                    ));
                }
            }
        }
        Ok(())
    }

    fn is_portable_for(&self, root: &Path) -> bool {
        let game_root = Self::game_data_root(root, &self.active_game);
        let managed_library_portable = self.library_root.starts_with(&game_root);
        let managed_migoto_portable = self
            .mods_dir
            .as_deref()
            .is_some_and(|path| path.starts_with(game_root.join("3DMigoto")));
        managed_library_portable && (!self.has_runtime() || managed_migoto_portable)
    }

    /// 已显式迁移到自定义存储根，或当前路径属于便携根时，直接沿用已加载配置。
    fn accepts_loaded_for(&self, root: &Path) -> bool {
        self.storage_migrated || self.is_portable_for(root)
    }

    fn fallback_from_loaded(loaded: &Self, root: &Path) -> Self {
        let active = if Self::is_supported_game(&loaded.active_game) {
            loaded.active_game.clone()
        } else {
            default_active_game()
        };
        let game_root = Self::game_data_root(root, &active);
        let mut fallback = loaded.clone();
        fallback.active_game = active.clone();
        fallback.game_profiles.remove(&active);
        fallback.library_root = game_root.join("Library");
        fallback.previous_library_root = Some(loaded.library_root.clone());
        fallback.mods_dir = fallback
            .has_runtime()
            .then(|| game_root.join("3DMigoto").join("Mods"));
        fallback.loader_exe = None;
        fallback
    }

    pub fn load() -> Self {
        let path = Self::config_path();
        if path.is_file() || Self::backup_path(&path).is_file() {
            let loaded = Self::load_from(&path);
            let root = Self::preferred_data_root();
            if loaded.accepts_loaded_for(&root) {
                return loaded;
            }
            if let Ok(migrated) = Self::migrate_legacy_to_portable(&loaded) {
                return migrated;
            }
            // 即使历史托管目录已离线，也不让新运行时继续写回旧绝对路径。
            let fallback = Self::fallback_from_loaded(&loaded, &root);
            let _ = fallback.save_to(&path);
            return fallback;
        }
        if let Some(legacy_path) = Self::legacy_config_path() {
            if legacy_path.is_file() || Self::backup_path(&legacy_path).is_file() {
                let legacy = Self::load_from(&legacy_path);
                if let Ok(migrated) = Self::migrate_legacy_to_portable(&legacy) {
                    return migrated;
                }
                // 迁移失败时仍然坚持使用便携根目录；旧库保留为待处理历史路径，
                // 防止应用继续把运行数据写回 C 盘。
                let fallback = Self::fallback_from_loaded(&legacy, &Self::preferred_data_root());
                let _ = fallback.save_to(&path);
                return fallback;
            }
        }
        Self::default_for_root(&Self::preferred_data_root())
    }

    /// 便携数据根：与程序同目录，便于整目录复制、压缩和恢复。
    pub fn preferred_data_root() -> PathBuf {
        Self::app_root()
    }

    pub fn data_root(&self) -> PathBuf {
        self.library_root
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .to_path_buf()
    }

    pub fn managed_migoto_dir(&self) -> PathBuf {
        self.data_root().join("3DMigoto")
    }

    pub fn managed_mods_dir(&self) -> PathBuf {
        self.managed_migoto_dir().join("Mods")
    }

    fn default_with_paths(library_root: PathBuf, mods_dir: Option<PathBuf>) -> Self {
        Self {
            library_root,
            active_game: default_active_game(),
            game_profiles: BTreeMap::new(),
            previous_library_root: None,
            storage_migrated: false,
            mods_dir,
            mod_sources: Vec::new(),
            auto_enable: false,
            warn_multiple_mods: default_warn_multiple_mods(),
            theme: default_theme(),
            appearance: Appearance::default(),
            character_category_name: default_character_category_name(),
            game_exe: None,
            loader_exe: None,
            favorite_characters: Vec::new(),
            work_mode: default_work_mode(),
            injection_delay_ms: default_injection_delay_ms(),
            github_token: String::new(),
            github_mirror: String::new(),
            desktop: Default::default(),
            migoto_version: None,
        }
    }

    fn default_for_root(root: &Path) -> Self {
        let game_root = Self::game_data_root(root, default_active_game().as_str());
        Self::default_with_paths(
            game_root.join("Library"),
            Some(game_root.join("3DMigoto").join("Mods")),
        )
    }

    pub(crate) fn config_root(path: &Path) -> PathBuf {
        let parent = path.parent().unwrap_or_else(|| Path::new("."));
        if parent.file_name().and_then(|name| name.to_str()) == Some("config") {
            parent.parent().unwrap_or(parent).to_path_buf()
        } else {
            parent.to_path_buf()
        }
    }

    fn resolve_path(root: &Path, path: PathBuf) -> PathBuf {
        if path.is_absolute() {
            path
        } else {
            root.join(path)
        }
    }

    fn portableize_path(root: &Path, path: &Path) -> PathBuf {
        path.strip_prefix(root)
            .map(Path::to_path_buf)
            .unwrap_or_else(|_| path.to_path_buf())
    }

    fn resolve_profile_paths(root: &Path, profile: &mut GameProfile) {
        profile.library_root = Self::resolve_path(root, profile.library_root.clone());
        profile.mods_dir = profile
            .mods_dir
            .take()
            .map(|value| Self::resolve_path(root, value));
        profile.loader_exe = profile
            .loader_exe
            .take()
            .map(|value| Self::resolve_path(root, value));
        profile.mod_sources = profile
            .mod_sources
            .drain(..)
            .map(|value| Self::resolve_path(root, value))
            .collect();
    }

    fn portableize_profile(root: &Path, profile: &mut GameProfile) {
        profile.library_root = Self::portableize_path(root, &profile.library_root);
        profile.mods_dir = profile
            .mods_dir
            .as_deref()
            .map(|path| Self::portableize_path(root, path));
        profile.loader_exe = profile
            .loader_exe
            .as_deref()
            .map(|path| Self::portableize_path(root, path));
        profile.mod_sources = profile
            .mod_sources
            .iter()
            .map(|path| Self::portableize_path(root, path))
            .collect();
    }

    fn persisted_for(&self, root: &Path) -> Self {
        let mut persisted = self.clone();
        persisted.library_root = Self::portableize_path(root, &self.library_root);
        persisted.mods_dir = self
            .mods_dir
            .as_deref()
            .map(|path| Self::portableize_path(root, path));
        persisted.loader_exe = self
            .loader_exe
            .as_deref()
            .map(|path| Self::portableize_path(root, path));
        persisted.mod_sources = self
            .mod_sources
            .iter()
            .map(|path| Self::portableize_path(root, path))
            .collect();
        for profile in persisted.game_profiles.values_mut() {
            Self::portableize_profile(root, profile);
        }
        persisted
    }

    /// 把旧版 `%APPDATA%/LiquiMod` 配置及其自有数据复制到便携应用目录。
    /// 外部游戏路径和外部 Mod 源只保留引用，绝不复制或删除。
    fn migrate_legacy_to_portable(legacy: &Self) -> std::io::Result<Self> {
        let root = Self::preferred_data_root();
        let active = if Self::is_supported_game(&legacy.active_game) {
            legacy.active_game.clone()
        } else {
            default_active_game()
        };
        let game_root = Self::game_data_root(&root, &active);
        fs::create_dir_all(&game_root)?;
        let portable_library = game_root.join("Library");
        let legacy_library = legacy.library_root.clone();

        if legacy_library.is_dir()
            && legacy_library.canonicalize().ok() != portable_library.canonicalize().ok()
            && !portable_library.exists()
        {
            let categories = liquimod_core::games::adapter(&active).fixed_categories();
            let source = liquimod_core::library::Library::open_for(&legacy_library, categories)
                .or_else(|_| liquimod_core::library::Library::init_for(&legacy_library, categories))
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            liquimod_core::storage::migrate_library(&source, &game_root)
                .map_err(|error| std::io::Error::other(error.to_string()))?;
        }

        let legacy_migoto = legacy.managed_migoto_dir();
        let portable_migoto = game_root.join("3DMigoto");
        if legacy.has_runtime()
            && legacy_migoto.is_dir()
            && legacy_migoto.canonicalize().ok() != portable_migoto.canonicalize().ok()
            && !portable_migoto.exists()
        {
            liquimod_core::storage::copy_managed_directory(&legacy_migoto, &portable_migoto)
                .map_err(|error| std::io::Error::other(error.to_string()))?;
        }

        let mut migrated = legacy.clone();
        migrated.active_game = active.clone();
        migrated.game_profiles.remove(&active);
        migrated.library_root = portable_library;
        migrated.mods_dir = migrated
            .has_runtime()
            .then(|| game_root.join("3DMigoto").join("Mods"));
        migrated.loader_exe = None;
        migrated.previous_library_root = Some(legacy_library);
        migrated.save_to(&Self::config_path())?;
        Ok(migrated)
    }

    /// 文件缺失或损坏时回退默认（library_root = config 文件同目录 Library/）。
    /// 主文件解析失败但备份仍有效时，优先恢复最近一次有效配置。
    pub fn load_from(path: &Path) -> Self {
        let backup = Self::backup_path(path);
        let parse = |candidate: &Path| -> Option<Config> {
            fs::read_to_string(candidate)
                .ok()
                .and_then(|raw| serde_json::from_str::<Config>(&raw).ok())
        };
        match parse(path).or_else(|| parse(&backup)) {
            Some(mut config) => {
                let root = Self::config_root(path);
                config.library_root = Self::resolve_path(&root, config.library_root);
                config.mods_dir = config
                    .mods_dir
                    .take()
                    .map(|value| Self::resolve_path(&root, value));
                config.loader_exe = config
                    .loader_exe
                    .take()
                    .map(|value| Self::resolve_path(&root, value));
                config.mod_sources = config
                    .mod_sources
                    .into_iter()
                    .map(|value| Self::resolve_path(&root, value))
                    .collect();
                for (game, profile) in &mut config.game_profiles {
                    Self::resolve_profile_paths(&root, profile);
                    // 旧配置只在顶层记录迁移标志，保留已迁移到自定义位置的档案。
                    if config.storage_migrated
                        && profile.library_root != Self::game_data_root(&root, game).join("Library")
                    {
                        profile.storage_migrated = true;
                    }
                }
                config.normalize();
                config
            }
            None => {
                let base = path.parent().unwrap_or_else(|| Path::new("."));
                Self::default_with_paths(base.join("Library"), None)
            }
        }
    }

    pub fn save_to(&self, path: &Path) -> std::io::Result<()> {
        let _guard = SAVE_LOCK
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let sequence = TEMP_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temp = path.with_extension(format!("json.tmp-{}-{sequence}", std::process::id()));
        let backup = Self::backup_path(path);
        let root = Self::config_root(path);
        let persisted = self.persisted_for(&root);
        let serialized = serde_json::to_string_pretty(&persisted).map_err(|error| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("Config 序列化失败：{error}"),
            )
        })?;
        if let Err(error) = fs::write(&temp, serialized) {
            let _ = fs::remove_file(&temp);
            return Err(error);
        }
        if !path.exists() {
            return match fs::rename(&temp, path) {
                Ok(()) => Ok(()),
                Err(error) => {
                    let _ = fs::remove_file(&temp);
                    Err(error)
                }
            };
        }
        if backup.exists() {
            if let Err(error) = fs::remove_file(&backup) {
                let _ = fs::remove_file(&temp);
                return Err(error);
            }
        }
        if let Err(error) = fs::rename(path, &backup) {
            let _ = fs::remove_file(&temp);
            return Err(error);
        }
        if let Err(error) = fs::rename(&temp, path) {
            let _ = fs::rename(&backup, path);
            let _ = fs::remove_file(&temp);
            return Err(error);
        }
        // 保留上一份有效配置作为备份；主文件损坏时 load_from 可回退恢复。
        Ok(())
    }

    fn backup_path(path: &Path) -> PathBuf {
        path.with_extension("json.bak")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_yields_default_next_to_config() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("LiquiMod").join("config.json");
        let c = Config::load_from(&path);
        assert_eq!(c.library_root, dir.path().join("LiquiMod").join("Library"));
        assert_eq!(c.mods_dir, None);
        assert!(c.mod_sources.is_empty());
        assert_eq!(c.active_game, "hsr");
        assert!(c.game_profiles.is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn resource_profiles_reject_nested_junction_aliases_and_case_collisions() {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
        let hsr = base.join("Library");
        let alias = base.join("alias");
        std::fs::create_dir(&hsr).unwrap();
        junction::create(&hsr, &alias).unwrap();
        let mut c = Config::default_for_root(base);
        c.switch_active_game("zzz", base).unwrap();
        let nested = c.check_library_location(base, &alias.join("pending/Library"));
        junction::delete(&alias).unwrap();
        assert!(nested.is_err());
        assert!(c
            .check_library_location(base, &base.join("lIbRaRy"))
            .is_err());
        assert!(c
            .check_library_location(base, &base.join("Library-two"))
            .is_err());
        c.check_library_location(base, &base.join("other/Library-two"))
            .unwrap();
    }

    #[test]
    fn game_profiles_keep_libraries_and_runtimes_separate_across_restarts() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let path = base.join("config/config.json");
        let mut c = Config::default_for_root(base);
        c.auto_enable = true;
        c.storage_migrated = true;
        for id in ["zzz", "wuwa"] {
            c.switch_active_game(id, base).unwrap();
            assert_eq!(c.library_root, base.join("Games").join(id).join("Library"));
            assert!(c.is_portable_for(base));
            assert!(!c.storage_migrated && !c.auto_enable);
            assert_eq!(
                c.mods_dir,
                Some(base.join("Games").join(id).join("3DMigoto/Mods"))
            );
            assert!(c.game_exe.is_none());
            assert!(c
                .check_library_location(base, &base.join("Library"))
                .is_err());
            c.check_library_location(base, &c.library_root).unwrap();
            c.favorite_characters.push(id.into());
            c.mods_dir = Some(base.join("fake"));
            c.auto_enable = true;
            c.save_to(&path).unwrap();
            c = Config::load_from(&path);
            assert_eq!(c.mods_dir, Some(c.managed_mods_dir()));
            assert!(c.auto_enable);
            assert!(c
                .check_library_location(base, &base.join("3DMigoto/Mods/Library"))
                .is_err());
            c.mods_dir = None;
            c.save_to(&path).unwrap();
            c = Config::load_from(&path);
            assert_eq!(c.mods_dir, Some(c.managed_mods_dir()));
            assert!(!c.auto_enable);
        }
        assert!(c
            .check_library_location(base, &base.join("Games/zzz/Library/mods/new"))
            .is_err());
        c.switch_active_game("zzz", base).unwrap();
        assert_eq!(c.favorite_characters, ["zzz"]);
        c.switch_active_game("hsr", base).unwrap();
        assert!(c.mods_dir.is_some() && c.auto_enable && c.storage_migrated);
        assert_eq!(c.library_root, base.join("Library"));
    }

    #[test]
    fn save_load_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        let c = Config {
            library_root: PathBuf::from("C:/lib"),
            active_game: "hsr".into(),
            game_profiles: BTreeMap::new(),
            previous_library_root: None,
            storage_migrated: false,
            mods_dir: Some(PathBuf::from("C:/game/Mods")),
            mod_sources: Vec::new(),
            auto_enable: true,
            warn_multiple_mods: true,
            theme: "auto".into(),
            appearance: Appearance::Classic,
            character_category_name: "角色".into(),
            game_exe: None,
            loader_exe: None,
            favorite_characters: Vec::new(),
            work_mode: "play".into(),
            injection_delay_ms: 500,
            github_token: String::new(),
            github_mirror: String::new(),
            desktop: Default::default(),
            migoto_version: Some("v2.4.2".into()),
        };
        c.save_to(&path).unwrap();
        assert_eq!(Config::load_from(&path), c);
    }

    #[test]
    fn corrupt_file_falls_back_to_default() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.json");
        fs::write(&path, "{ not json").unwrap();
        let c = Config::load_from(&path);
        assert_eq!(c.library_root, dir.path().join("Library"));
        assert_eq!(c.active_game, "hsr");
    }

    #[test]
    fn auto_enable_defaults_false_and_roundtrips() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("config.json");
        std::fs::write(&path, r#"{"library_root":"C:/L","mods_dir":null}"#).unwrap();
        let c: Config = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(!c.auto_enable);
        assert_eq!(c.active_game, "hsr");
        let mut c = c;
        c.auto_enable = true;
        c.save_to(&path).unwrap();
        let c2: Config = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert!(c2.auto_enable);
    }

    #[test]
    fn multiple_mod_warning_defaults_true_and_roundtrips() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("config.json");
        std::fs::write(&path, r#"{"library_root":"C:/L","mods_dir":null}"#).unwrap();
        let mut c = Config::load_from(&path);
        assert!(c.warn_multiple_mods);
        c.warn_multiple_mods = false;
        c.save_to(&path).unwrap();
        assert!(!Config::load_from(&path).warn_multiple_mods);
    }

    #[test]
    fn exe_paths_default_none_and_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("config.json");
        std::fs::write(&path, r#"{"library_root":"C:/L","mods_dir":null}"#).unwrap();
        let c = Config::load_from(&path);
        assert_eq!(c.game_exe, None);
        assert_eq!(c.loader_exe, None);
        let mut c = c;
        c.game_exe = Some(PathBuf::from("C:/game/StarRail.exe"));
        c.save_to(&path).unwrap();
        assert_eq!(
            Config::load_from(&path).game_exe,
            Some(PathBuf::from("C:/game/StarRail.exe"))
        );
    }

    #[test]
    fn theme_and_category_name_default_and_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("config.json");
        std::fs::write(&path, r#"{"library_root":"C:/L","mods_dir":null}"#).unwrap();
        let c = Config::load_from(&path);
        assert_eq!(c.theme, "auto");
        assert_eq!(c.appearance, Appearance::Classic);
        assert_eq!(c.character_category_name, "角色");
        let mut c = c;
        c.theme = "light".into();
        c.appearance = Appearance::Glass;
        c.character_category_name = "机体".into();
        c.save_to(&path).unwrap();
        let c2 = Config::load_from(&path);
        assert_eq!(c2.theme, "light");
        assert_eq!(c2.appearance, Appearance::Glass);
        assert_eq!(c2.character_category_name, "机体");
    }

    #[test]
    fn invalid_appearance_resets_only_the_style() {
        for value in [r#""unknown""#, "null", "{}", "42"] {
            let json = format!(
                r#"{{"library_root":"C:/L","theme":"dark","appearance":{value},"auto_enable":true}}"#
            );
            let cfg: Config = serde_json::from_str(&json).unwrap();
            assert_eq!(cfg.appearance, Appearance::Classic);
            assert_eq!(cfg.theme, "dark");
            assert!(cfg.auto_enable);
            assert_eq!(cfg.library_root, Path::new("C:/L"));
            assert!(serde_json::from_str::<Appearance>(value).is_err());
        }
    }

    #[test]
    fn old_config_defaults_to_hsr_and_drops_invalid_active_game() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("config.json");
        std::fs::write(
            &path,
            r#"{"library_root":"C:/L","mods_dir":null,"active_game":"unknown"}"#,
        )
        .unwrap();
        let c = Config::load_from(&path);
        assert_eq!(c.active_game, "hsr");
        assert!(c.game_profiles.is_empty());
    }

    #[test]
    fn switch_game_persists_independent_profiles() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let path = base.join("config.json");

        let mut initial = Config::default_for_root(base);
        initial.theme = "dark".into();
        initial.warn_multiple_mods = false;
        initial.game_exe = Some(PathBuf::from("C:/HSR/StarRail.exe"));
        initial.favorite_characters = vec!["A".into()];
        initial.save_to(&path).unwrap();

        let mut loaded = Config::load_from(&path);
        assert_eq!(loaded.active_game, "hsr");
        loaded.switch_active_game("genshin", base).unwrap();
        assert_eq!(loaded.active_game, "genshin");
        assert_eq!(
            loaded.library_root,
            base.join("Games").join("genshin").join("Library")
        );
        assert_eq!(
            loaded.mods_dir,
            Some(
                base.join("Games")
                    .join("genshin")
                    .join("3DMigoto")
                    .join("Mods")
            )
        );
        assert_eq!(loaded.game_exe, None);
        assert!(loaded.favorite_characters.is_empty());
        assert_eq!(loaded.theme, "dark");
        assert!(!loaded.warn_multiple_mods);

        loaded.game_exe = Some(PathBuf::from("C:/Genshin/GenshinImpact.exe"));
        loaded.favorite_characters = vec!["Furina".into()];
        loaded.migoto_version = Some("8.9.5".into());
        loaded.save_to(&path).unwrap();

        let mut reloaded = Config::load_from(&path);
        assert_eq!(reloaded.active_game, "genshin");
        assert_eq!(
            reloaded.library_root,
            base.join("Games").join("genshin").join("Library")
        );
        assert!(!reloaded.game_profiles.contains_key("genshin"));
        let hsr_profile = reloaded.game_profiles.get("hsr").expect("应保留崩铁档案");
        assert_eq!(hsr_profile.library_root, base.join("Library"));
        assert_eq!(
            hsr_profile.mods_dir,
            Some(base.join("3DMigoto").join("Mods"))
        );
        assert_eq!(
            hsr_profile.game_exe,
            Some(PathBuf::from("C:/HSR/StarRail.exe"))
        );
        assert_eq!(hsr_profile.favorite_characters, vec!["A".to_string()]);

        reloaded.switch_active_game("hsr", base).unwrap();
        assert_eq!(reloaded.active_game, "hsr");
        assert_eq!(reloaded.library_root, base.join("Library"));
        assert_eq!(
            reloaded.game_exe,
            Some(PathBuf::from("C:/HSR/StarRail.exe"))
        );
        assert_eq!(reloaded.favorite_characters, vec!["A".to_string()]);
        assert_eq!(reloaded.migoto_version, None);
        assert_eq!(reloaded.theme, "dark");
        let genshin_profile = reloaded
            .game_profiles
            .get("genshin")
            .expect("应保留原神档案");
        assert_eq!(genshin_profile.migoto_version.as_deref(), Some("8.9.5"));
        assert_eq!(
            genshin_profile.favorite_characters,
            vec!["Furina".to_string()]
        );
        assert_eq!(
            genshin_profile.game_exe,
            Some(PathBuf::from("C:/Genshin/GenshinImpact.exe"))
        );
    }

    #[test]
    fn switch_game_validation_and_noop() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        let mut cfg = Config::default_for_root(base);
        assert!(cfg.switch_active_game("unknown", base).is_err());
        assert_eq!(cfg.active_game, "hsr");
        assert!(cfg.switch_active_game("hsr", base).is_ok());
        assert_eq!(cfg.active_game, "hsr");
        assert!(cfg.game_profiles.is_empty());
    }

    #[test]
    fn migrated_custom_storage_root_is_accepted_without_legacy_rewrite() {
        let tmp = tempfile::tempdir().unwrap();
        let app_root = tmp.path().join("app");
        let mut cfg = Config::default_for_root(&app_root);
        cfg.library_root = tmp.path().join("custom").join("Library");
        cfg.mods_dir = Some(tmp.path().join("custom").join("3DMigoto").join("Mods"));
        assert!(!cfg.accepts_loaded_for(&app_root));
        cfg.storage_migrated = true;
        assert!(cfg.accepts_loaded_for(&app_root));

        let path = tmp.path().join("config.json");
        cfg.save_to(&path).unwrap();
        let loaded = Config::load_from(&path);
        assert!(loaded.storage_migrated);
        assert_eq!(loaded.library_root, cfg.library_root);
    }

    #[test]
    fn load_from_recovers_from_valid_backup_when_primary_is_corrupt() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("config.json");
        let mut first = Config::default_for_root(tmp.path());
        first.theme = "dark".into();
        first.save_to(&path).unwrap();
        let mut second = first.clone();
        second.theme = "light".into();
        second.save_to(&path).unwrap();

        assert_eq!(Config::load_from(&path).theme, "light");
        let backup = Config::backup_path(&path);
        assert!(backup.is_file());
        fs::write(&path, "{ broken json").unwrap();
        let recovered = Config::load_from(&path);
        assert_eq!(recovered.theme, "dark");
    }
}
