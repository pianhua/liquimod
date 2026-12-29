use crate::db::Database;
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::games::Game;
use crate::managed_path::{checked, exists, ordinary_tree, UNSAFE};
use crate::models::{ModEntry, ModStorageKind};
use crate::paths::{is_valid_segment, LibraryLayout};
use crate::safe_path::is_link;
use crate::variants::{select_variant, variants_from_names, ModVariant};
use rayon::prelude::*;
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

pub(crate) const INSTALLING_MARKER: &str = ".liquimod-installing";
pub(crate) static INSTALL_LOCK: Mutex<()> = Mutex::new(());

pub struct Library {
    pub layout: LibraryLayout,
    pub db: Database,
}

/// 文件系统快照。遍历目录和检测变体均在写事务之外完成。
struct ScannedMod {
    stats: (i64, i64),
    variants: Vec<ModVariant>,
}

impl ScannedMod {
    fn read(path: &Path) -> Self {
        let mut root_dirs = Vec::new();
        let stats = collect_stats(path, &mut root_dirs).unwrap_or((-1, -1));
        Self {
            stats,
            variants: variants_from_names(root_dirs),
        }
    }

    fn sync(&self, db: &Database, id: i64, current: Option<&ModEntry>) -> Result<()> {
        // 读取中断时不使用残缺的目录列表重置当前变体。
        if self.stats == (-1, -1) {
            return Ok(());
        }
        if current.map(|m| (m.size_bytes, m.file_count)) != Some(self.stats) {
            db.update_stats(id, self.stats.0, self.stats.1)?;
        }
        let requested = current.and_then(|m| m.active_variant.as_deref());
        let active = select_variant(&self.variants, requested);
        if active.as_deref() != requested {
            db.set_active_variant(id, active.as_deref())?;
        }
        Ok(())
    }
}

struct ExternalSource {
    character: String,
    name: String,
    path: String,
}

impl Library {
    pub fn init(root: &Path) -> Result<Self> {
        Self::init_for(root, &Database::FIXED_TYPES)
    }

    /// 初始化指定游戏的仓库并按该游戏固定分类预置数据库。
    pub fn init_for(root: &Path, categories: &[(&'static str, &'static str, i64)]) -> Result<Self> {
        let layout = LibraryLayout::new(root);
        std::fs::create_dir_all(root)?;
        std::fs::create_dir_all(checked(root, Path::new("mods"))?)?;
        let db = Database::open_for(&layout.db_path(), categories)?;
        crate::scratch::recover(root)?;
        recover_pending_installs(&layout, &db)?;
        crate::recycle::recover(&layout, &db)?;
        Ok(Self { layout, db })
    }

    pub fn open(root: &Path) -> Result<Self> {
        Self::open_for(root, &Database::FIXED_TYPES)
    }

    /// 打开指定游戏既有仓库（缺失固定分类时按该游戏分类补齐）。
    pub fn open_for(root: &Path, categories: &[(&'static str, &'static str, i64)]) -> Result<Self> {
        let layout = LibraryLayout::new(root);
        checked(root, Path::new("mods"))?;
        let db = Database::open_for(&layout.db_path(), categories)?;
        crate::scratch::recover(root)?;
        recover_pending_installs(&layout, &db)?;
        crate::recycle::recover(&layout, &db)?;
        Ok(Self { layout, db })
    }

    pub fn list(&self) -> Result<Vec<ModEntry>> {
        self.db.list_mods()
    }

    pub fn scan(&self) -> Result<Vec<ModEntry>> {
        self.scan_all(&[])
    }

    /// 同一轮内对托管库和配置的外部源做一次统计、一次索引提交。
    pub fn scan_with_sources(&self, roots: &[PathBuf], game: &dyn Game) -> Result<Vec<ModEntry>> {
        let sources = self.discover_external_sources(roots, game)?;
        self.scan_all(&sources)
    }

    fn scan_all(&self, sources: &[ExternalSource]) -> Result<Vec<ModEntry>> {
        recover_pending_installs(&self.layout, &self.db)?;
        crate::recycle::recover(&self.layout, &self.db)?;
        let revision = self.db.migration_revision()?;
        let existing = self.db.list_mods()?;
        let managed = self.scan_managed_dirs()?;
        let external = scan_external_dirs(sources, &existing);
        let result = self.db.apply_scan(revision, || {
            // 保留原来的重名优先级：已收录的条目优先，随后是外部源、托管目录。
            for source in sources {
                self.index_source(source)?;
            }
            let refreshed;
            let indexed = if sources.is_empty() {
                &existing
            } else {
                refreshed = self.db.list_mods()?;
                &refreshed
            };
            let mut by_name = HashMap::with_capacity(indexed.len());
            for entry in indexed {
                by_name.insert((entry.character.as_str(), entry.name.as_str()), entry);
                if entry.storage_kind == ModStorageKind::External {
                    if let Some(scan) = entry.source_path.as_deref().and_then(|p| external.get(p)) {
                        scan.sync(&self.db, entry.id, Some(entry))?;
                    }
                }
            }

            for (character, name, scan) in &managed {
                let current = by_name.remove(&(character.as_str(), name.as_str()));
                if current.is_some_and(|m| m.storage_kind == ModStorageKind::External) {
                    continue;
                }
                let rel = format!("mods/{character}/{name}");
                let id = match current {
                    Some(m) if m.rel_path == rel => m.id,
                    _ => self.db.upsert_mod(character, name, &rel)?,
                };
                scan.sync(&self.db, id, current)?;
            }
            for missing in by_name.into_values() {
                if missing.storage_kind == ModStorageKind::Managed {
                    self.db.remove_mod(missing.id)?;
                }
            }
            self.db.list_mods()
        })?;

        // 仅在提交成功后回收缓存，避免回滚后丢失原有缩略图。
        let valid_ids = result.iter().map(|m| m.id).collect();
        crate::thumbs::gc_thumbnails(&self.layout.root, &valid_ids);
        Ok(result)
    }

    fn scan_managed_dirs(&self) -> Result<Vec<(String, String, ScannedMod)>> {
        let mods_root = checked(&self.layout.root, Path::new("mods"))?;
        if !mods_root.is_dir() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("library mods root missing: {}", mods_root.display()),
            )
            .into());
        }
        let mut candidates = Vec::new();
        for char_entry in std::fs::read_dir(&mods_root)? {
            let char_entry = char_entry?;
            let character = char_entry.file_name().to_string_lossy().into_owned();
            let ft = char_entry.file_type()?;
            if !ft.is_dir() || ft.is_symlink() || !is_valid_segment(&character) {
                continue;
            }
            for mod_entry in std::fs::read_dir(char_entry.path())? {
                let mod_entry = mod_entry?;
                let name = mod_entry.file_name().to_string_lossy().into_owned();
                let ft = mod_entry.file_type()?;
                if !ft.is_dir() || ft.is_symlink() || !is_valid_segment(&name) {
                    continue;
                }
                candidates.push((character.clone(), name, mod_entry.path()));
            }
        }
        Ok(candidates
            .into_par_iter()
            .filter_map(|(character, name, path)| {
                if matches!(
                    std::fs::symlink_metadata(path.join(INSTALLING_MARKER)),
                    Ok(metadata) if metadata.file_type().is_file()
                ) {
                    return None;
                }
                Some((character, name, ScannedMod::read(&path)))
            })
            .collect())
    }

    /// 扫描用户配置的外部 Mod 源目录。
    ///
    /// 每个源支持两种常见布局：
    /// - 源目录本身就是一个 Mod；
    /// - 源目录下直接放 Mod，或按“角色/Mod”放置。
    ///
    /// 只建立索引，不复制、移动、重命名或删除源文件。
    pub fn scan_external_sources(&self, roots: &[PathBuf], game: &dyn Game) -> Result<usize> {
        let sources = self.discover_external_sources(roots, game)?;
        let revision = self.db.migration_revision()?;
        let external = scan_external_dirs(&sources, &[]);
        self.db.apply_scan(revision, || {
            let mut discovered = 0;
            for source in &sources {
                if let Some((id, added)) = self.index_source(source)? {
                    if let Some(scan) = external.get(source.path.as_str()) {
                        scan.sync(&self.db, id, Some(&self.db.get_mod(id)?))?;
                    }
                    discovered += usize::from(added);
                }
            }
            Ok(discovered)
        })
    }

    fn index_source(&self, source: &ExternalSource) -> Result<Option<(i64, bool)>> {
        match self
            .db
            .index_external_mod(&source.character, &source.name, &source.path)
        {
            Ok(indexed) => Ok(Some(indexed)),
            Err(crate::error::LiquiModError::DestinationExists { .. }) => {
                // 同名冲突只跳过当前外部条目，不能让整个外部源扫描/对账永久失败。
                tracing::warn!(
                    "skipping conflicting external mod: {}/{} ({})",
                    source.character,
                    source.name,
                    source.path
                );
                Ok(None)
            }
            Err(error) => Err(error),
        }
    }

    fn discover_external_sources(
        &self,
        roots: &[PathBuf],
        game: &dyn Game,
    ) -> Result<Vec<ExternalSource>> {
        let library_root = self.layout.root.canonicalize()?;
        let mut sources = Vec::new();
        let mut seen_sources = HashSet::new();

        for configured_root in roots {
            let Ok(root) = configured_root.canonicalize() else {
                continue;
            };
            if !root.is_dir()
                || root == library_root
                || root.starts_with(&library_root)
                || library_root.starts_with(&root)
            {
                continue;
            }

            let mut candidates: Vec<(PathBuf, Option<String>)> = Vec::new();
            if looks_like_mod_folder(&root) {
                candidates.push((root.clone(), None));
            } else if let Ok(first_level) = std::fs::read_dir(&root) {
                for first in first_level.flatten() {
                    let first_path = first.path();
                    if !first.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
                        continue;
                    }
                    if looks_like_mod_folder(&first_path) {
                        candidates.push((first_path, None));
                        continue;
                    }
                    let character_hint = first.file_name().to_string_lossy().into_owned();
                    if let Ok(second_level) = std::fs::read_dir(&first_path) {
                        for second in second_level.flatten() {
                            let second_path = second.path();
                            if second.file_type().map(|ft| ft.is_dir()).unwrap_or(false)
                                && looks_like_mod_folder(&second_path)
                            {
                                candidates.push((second_path, Some(character_hint.clone())));
                            }
                        }
                    }
                }
            }

            for (source, character_hint) in candidates {
                let source = source.canonicalize()?;
                let source_text = source
                    .to_string_lossy()
                    .trim_start_matches(r"\\?\")
                    .to_string();
                if !seen_sources.insert(source_text.clone()) {
                    continue;
                }
                let name = source
                    .file_name()
                    .and_then(|value| value.to_str())
                    .filter(|value| is_valid_segment(value))
                    .unwrap_or("External Mod")
                    .to_string();
                let character = character_hint
                    .filter(|value| is_valid_segment(value))
                    .or_else(|| crate::games::infer_character(&source, game))
                    .unwrap_or_else(|| "Others".to_string());
                sources.push(ExternalSource {
                    character,
                    name,
                    path: source_text,
                });
            }
        }
        Ok(sources)
    }

    /// 把外部文件夹复制进仓库并收录索引。已存在同名 mod 时合并（源文件覆盖同名项，保留目标额外文件）。
    /// 复制先在同卷临时目录完成，再原子切换；中途失败不会删除既有目标目录或源目录。
    pub fn add_folder(&self, src: &Path, character: &str, name: &str) -> Result<ModEntry> {
        if !is_valid_segment(character) {
            return Err(crate::error::LiquiModError::InvalidName(character.into()));
        }
        if !is_valid_segment(name) {
            return Err(crate::error::LiquiModError::InvalidName(name.into()));
        }
        // 同名合并只适用于托管目录，外部条目必须在复制或替换任何文件前拒绝。
        if self
            .db
            .find_mod(character, name)?
            .is_some_and(|m| m.storage_kind == ModStorageKind::External)
        {
            return Err(crate::error::LiquiModError::DestinationExists {
                character: character.into(),
                name: name.into(),
            });
        }
        let rel = format!("mods/{character}/{name}");
        let root = &self.layout.root;
        let dest = checked(root, Path::new(&rel))?;
        if !exists(src)? {
            return Err(crate::error::LiquiModError::ModNotFound(
                src.display().to_string(),
            ));
        }
        let src_canon = src.canonicalize()?;
        let dest_canon = canonicalize_allow_missing(&dest)?;
        if src_canon.starts_with(&dest_canon) || dest_canon.starts_with(&src_canon) {
            return Err(crate::error::LiquiModError::InvalidName(name.into()));
        }

        let scratch = crate::scratch::Scratch::new(Some(root))?;
        let staging = scratch.path();
        if staging.canonicalize()?.starts_with(&src_canon) {
            return Err(Invalid(UNSAFE));
        }
        copy_dir_recursive(&src_canon, staging)?;

        // 长时间复制后再次核对父目录。即使目标仍在仓库内，也不能经由链接写入另一角色。
        let dest = checked(root, Path::new(&rel))?;
        let tmp_root = checked(root, Path::new("tmp"))?;
        let backup = if exists(&dest)? {
            ordinary_tree(&dest)?;
            copy_dir_missing_only(&dest, staging)?;
            let backup = tmp_root.join(format!("liquimod-backup-{}", uuid::Uuid::new_v4()));
            if exists(&backup)? {
                return Err(Invalid(UNSAFE));
            }
            checked(root, Path::new(&rel))?;
            std::fs::rename(&dest, &backup)?;
            if let Err(error) = std::fs::rename(staging, &dest) {
                if matches!(exists(&dest), Ok(false)) {
                    let _ = std::fs::rename(&backup, &dest);
                }
                return Err(error.into());
            }
            Some(backup)
        } else {
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent)?;
            }
            checked(root, Path::new(&rel))?;
            std::fs::rename(staging, &dest)?;
            None
        };
        let commit = (|| -> Result<ModEntry> {
            let id = self.db.upsert_mod(character, name, &rel)?;
            refresh_stats(&self.db, id, &dest)?;
            self.db.get_mod(id)
        })();
        match commit {
            Ok(entry) => {
                if let Some(backup) = backup {
                    // 旧副本只有在本次切换成功且仍是原托管目录时才可清理。
                    if checked(root, Path::new("tmp")).is_ok() && ordinary_tree(&backup).is_ok() {
                        let _ = std::fs::remove_dir_all(backup);
                    }
                }
                Ok(entry)
            }
            Err(error) => {
                // 将本次内容移回有归属的暂存区，避免按路径递归删除。意外中断时保留备份。
                if checked(root, Path::new(&rel)).is_ok()
                    && checked(root, Path::new("tmp")).is_ok()
                    && std::fs::rename(&dest, staging).is_ok()
                {
                    if let Some(backup) = backup {
                        let _ = std::fs::rename(&backup, &dest);
                    }
                }
                Err(error)
            }
        }
    }

    /// 连接外部 Mod，不复制也不取得源目录所有权。
    pub fn add_external_folder(&self, src: &Path, character: &str, name: &str) -> Result<ModEntry> {
        if !is_valid_segment(character) {
            return Err(crate::error::LiquiModError::InvalidName(character.into()));
        }
        if !is_valid_segment(name) {
            return Err(crate::error::LiquiModError::InvalidName(name.into()));
        }
        if !src.is_dir() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("external mod folder missing: {}", src.display()),
            )
            .into());
        }
        let source = src.canonicalize()?;
        let library = self.layout.root.canonicalize()?;
        if source.starts_with(&library) || library.starts_with(&source) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "external mod folder overlaps the managed library",
            )
            .into());
        }
        if self.db.name_taken(character, name, -1)? {
            return Err(crate::error::LiquiModError::DestinationExists {
                character: character.into(),
                name: name.into(),
            });
        }
        let source_text = source
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_string();
        if self.db.external_path_taken(&source_text)? {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "external mod folder is already connected",
            )
            .into());
        }
        let id = self.db.insert_external_mod(character, name, &source_text)?;
        refresh_stats(&self.db, id, &source)?;
        let active = crate::variants::active_variant_name(&source, None);
        self.db.set_active_variant(id, active.as_deref())?;
        self.db.get_mod(id)
    }

    pub fn entry_source_dir(&self, entry: &ModEntry) -> Result<PathBuf> {
        match entry.storage_kind {
            ModStorageKind::Managed => {
                let path = crate::managed_path::original(&self.layout, entry)?;
                if path.is_dir() {
                    Ok(path)
                } else {
                    Err(crate::error::LiquiModError::ModNotFound(
                        path.display().to_string(),
                    ))
                }
            }
            ModStorageKind::External => {
                let path = entry
                    .source_path
                    .as_deref()
                    .map(PathBuf::from)
                    .filter(|path| path.is_dir())
                    .ok_or_else(|| {
                        crate::error::LiquiModError::ModNotFound(format!(
                            "external source unavailable: {}",
                            entry.source_path.as_deref().unwrap_or("unknown")
                        ))
                    })?;
                Ok(path.canonicalize().unwrap_or(path))
            }
        }
    }

    /// 重命名仓库内 Mod（只动文件系统与 DB；Junction 重建由调用方负责）。
    /// 校验失败/冲突时目录保持原样。
    pub fn rename_mod(&self, id: i64, new_name: &str) -> Result<ModEntry> {
        if !is_valid_segment(new_name) {
            return Err(crate::error::LiquiModError::InvalidName(new_name.into()));
        }
        let entry = self.db.get_mod(id)?;
        if entry.name == new_name {
            return Ok(entry);
        }
        if self.db.name_taken(&entry.character, new_name, id)? {
            return Err(crate::error::LiquiModError::DestinationExists {
                character: entry.character.clone(),
                name: new_name.into(),
            });
        }
        if entry.storage_kind == ModStorageKind::External {
            self.db.rename_mod(id, new_name, &entry.rel_path)?;
            return self.db.get_mod(id);
        }
        let old_dir = crate::managed_path::original(&self.layout, &entry)?;
        let new_rel = format!("mods/{}/{}", entry.character, new_name);
        let new_dir = checked(&self.layout.root, Path::new(&new_rel))?;
        if exists(&new_dir)? && !same_file::is_same_file(&old_dir, &new_dir)? {
            return Err(crate::error::LiquiModError::DestinationExists {
                character: entry.character.clone(),
                name: new_name.into(),
            });
        }
        std::fs::rename(&old_dir, &new_dir)?;
        if let Err(e) = self.db.rename_mod(id, new_name, &new_rel) {
            let _ = std::fs::rename(&new_dir, &old_dir); // DB 失败回滚目录
            return Err(e);
        }
        self.db.get_mod(id)
    }

    /// 将仓库内 Mod 移动到另一个角色目录下（物理移动目录 + 更新 DB；Junction 重建由调用方负责）。
    /// 目标角色不存在时会自动创建其根目录。
    pub fn reassign_character(&self, id: i64, new_character: &str) -> Result<ModEntry> {
        if !is_valid_segment(new_character) {
            return Err(crate::error::LiquiModError::InvalidName(
                new_character.into(),
            ));
        }
        let entry = self.db.get_mod(id)?;
        if entry.character == new_character {
            return Ok(entry);
        }
        if self.db.name_taken(new_character, &entry.name, id)? {
            return Err(crate::error::LiquiModError::DestinationExists {
                character: new_character.into(),
                name: entry.name.clone(),
            });
        }
        if entry.storage_kind == ModStorageKind::External {
            self.db
                .reassign_character(id, new_character, &entry.rel_path)?;
            return self.db.get_mod(id);
        }
        let old_dir = crate::managed_path::original(&self.layout, &entry)?;
        let new_rel = format!("mods/{}/{}", new_character, entry.name);
        let new_dir = crate::managed_path::checked(&self.layout.root, Path::new(&new_rel))?;
        if new_dir.try_exists()? {
            return Err(crate::error::LiquiModError::DestinationExists {
                character: new_character.into(),
                name: entry.name.clone(),
            });
        }
        if let Some(parent) = new_dir.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(&old_dir, &new_dir)?;
        if let Err(e) = self.db.reassign_character(id, new_character, &new_rel) {
            let _ = std::fs::rename(&new_dir, &old_dir); // DB 失败回滚目录
            return Err(e);
        }
        self.db.get_mod(id)
    }
}

/// 规范化路径；若路径尚不存在，则规范化最近的已存在祖先并拼接缺失尾部。
fn canonicalize_allow_missing(path: &Path) -> Result<PathBuf> {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()?.join(path)
    };
    let mut cursor = absolute.as_path();
    let mut missing: Vec<std::ffi::OsString> = Vec::new();
    loop {
        if let Ok(canon) = cursor.canonicalize() {
            let mut result = canon;
            for part in missing.iter().rev() {
                result.push(part);
            }
            return Ok(result);
        }
        let Some(name) = cursor.file_name() else {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                format!("path has no existing ancestor: {}", path.display()),
            )
            .into());
        };
        missing.push(name.to_os_string());
        match cursor.parent() {
            Some(parent) if parent != cursor => cursor = parent,
            _ => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!("path has no existing ancestor: {}", path.display()),
                )
                .into())
            }
        }
    }
}

/// 仅复制目标中尚不存在的条目，用于同名 Mod 合并时保留既有文件。
fn copy_dir_missing_only(src: &Path, dest: &Path) -> Result<()> {
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let from = entry.path();
        let to = dest.join(entry.file_name());
        let ft = std::fs::symlink_metadata(&from)?;
        if is_link(&ft) || (!ft.is_dir() && !ft.is_file()) {
            return Err(Invalid(UNSAFE));
        }
        match std::fs::symlink_metadata(&to) {
            Ok(metadata) => {
                if is_link(&metadata) || ft.is_dir() != metadata.is_dir() {
                    return Err(Invalid(UNSAFE));
                }
                if ft.is_dir() {
                    copy_dir_missing_only(&from, &to)?;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if ft.is_dir() {
                    std::fs::create_dir_all(&to)?;
                    copy_dir_missing_only(&from, &to)?;
                } else if ft.is_file() {
                    std::fs::copy(&from, &to)?;
                }
            }
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dest: &Path) -> Result<()> {
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let from = entry.path();
        let to = dest.join(entry.file_name());
        let ft = std::fs::symlink_metadata(&from)?;
        // 明确跳过所有链接，包括 Windows 目录联接。
        if is_link(&ft) {
            continue;
        }
        if ft.is_dir() {
            std::fs::create_dir_all(&to)?;
            copy_dir_recursive(&from, &to)?;
        } else if ft.is_file() {
            std::fs::copy(&from, &to)?;
        } else {
            return Err(Invalid(UNSAFE));
        }
    }
    Ok(())
}

/// 外部源可能也已在数据库中，按规范路径去重。离线时保留上次成功的统计和变体。
fn scan_external_dirs<'a>(
    sources: &'a [ExternalSource],
    existing: &'a [ModEntry],
) -> HashMap<&'a str, ScannedMod> {
    let indexed = existing
        .iter()
        .filter(|m| m.storage_kind == ModStorageKind::External)
        .filter_map(|m| m.source_path.as_deref());
    let paths: HashSet<_> = sources
        .iter()
        .map(|s| s.path.as_str())
        .chain(indexed)
        .collect();
    paths
        .into_par_iter()
        .filter_map(|path| {
            let root = Path::new(path);
            if !root.is_dir() {
                return None;
            }
            let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
            Some((path, ScannedMod::read(&root)))
        })
        .collect()
}

fn looks_like_mod_folder(path: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(path) else {
        return false;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        let kind = entry.file_type().ok();
        if kind.as_ref().is_some_and(|value| value.is_dir())
            && matches!(
                name.as_str(),
                "res" | "resources" | "texture" | "textures" | "shaderfixes"
            )
        {
            return true;
        }
        if kind.as_ref().is_some_and(|value| value.is_file())
            && matches!(
                std::path::Path::new(&name)
                    .extension()
                    .and_then(|value| value.to_str()),
                Some("ini" | "buf" | "ib" | "dds" | "hlsl" | "json")
            )
        {
            return true;
        }
    }
    false
}

/// 统计文件的同时收集第一层目录名，避免为识别变体反复读取根目录。
fn collect_stats(dir: &Path, root_dirs: &mut Vec<String>) -> std::io::Result<(i64, i64)> {
    let mut stack = vec![dir.to_path_buf()];
    let (mut size, mut count) = (0i64, 0i64);
    while let Some(current) = stack.pop() {
        for entry in std::fs::read_dir(&current)? {
            let entry = entry?;
            let ft = entry.file_type()?;
            if ft.is_dir() && !ft.is_symlink() {
                if current == dir {
                    root_dirs.push(entry.file_name().to_string_lossy().into_owned());
                }
                stack.push(entry.path());
            } else if ft.is_file() {
                count += 1;
                size += entry.metadata()?.len() as i64;
            }
        }
    }
    Ok((size, count))
}

/// 任意一级读取失败都保留旧值，避免将部分统计误写入索引。
fn dir_stats(dir: &Path) -> (i64, i64) {
    collect_stats(dir, &mut Vec::new()).unwrap_or((-1, -1))
}

/// 刷新 mod 统计：仅统计成功（非 -1）时更新 DB，失败保留旧值。
fn refresh_stats(db: &Database, id: i64, path: &Path) -> Result<()> {
    let (size, count) = dir_stats(path);
    if (size, count) != (-1, -1) {
        db.update_stats(id, size, count)?;
    }
    Ok(())
}

fn recover_pending_installs(layout: &LibraryLayout, db: &Database) -> Result<()> {
    let _install_lock = INSTALL_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    for (op_id, op, payload) in db.pending_ops()? {
        if op != "install" {
            continue;
        }
        if let Some(destination) = install_destination(layout, &payload) {
            remove_partial_install(&layout.root, &destination)?;
        }
        db.remove_op(op_id)?;
    }
    Ok(())
}

fn install_destination(layout: &LibraryLayout, payload: &str) -> Option<PathBuf> {
    let payload_path = Path::new(payload);
    let relative = if payload_path.is_absolute() {
        payload_path.strip_prefix(&layout.root).ok()?
    } else {
        payload_path
    };
    let mut components = relative.components();
    let Component::Normal(root) = components.next()? else {
        return None;
    };
    let Component::Normal(character) = components.next()? else {
        return None;
    };
    let Component::Normal(name) = components.next()? else {
        return None;
    };
    if components.next().is_some() {
        return None;
    }
    let root = root.to_str()?;
    let character = character.to_str()?;
    let name = name.to_str()?;
    if root != "mods" || !is_valid_segment(character) || !is_valid_segment(name) {
        return None;
    }
    Some(layout.mod_dir(character, name))
}

/// 回滚、崩溃恢复使用同一套归属检查。无标记的目录绝不删除。
pub(crate) fn remove_partial_install(root: &Path, destination: &Path) -> Result<()> {
    let rel = destination
        .strip_prefix(root)
        .map_err(|_| Invalid(UNSAFE))?;
    let dir = checked(root, rel)?;
    let marker = dir.join(INSTALLING_MARKER);
    match std::fs::symlink_metadata(marker) {
        Ok(meta) if !is_link(&meta) && meta.is_file() && meta.len() == 0 => {
            ordinary_tree(&dir)?;
            std::fs::remove_dir_all(dir)?;
        }
        Ok(_) => return Err(Invalid(UNSAFE)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
        Err(error) => return Err(error.into()),
    };
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn init_creates_layout_and_scan_reconciles() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        assert!(lib.layout.mods_root().is_dir());
        assert!(lib.layout.db_path().is_file());

        fs::create_dir_all(lib.layout.mod_dir("Firefly", "Summer")).unwrap();
        fs::create_dir_all(lib.layout.mod_dir("Acheron", "Black")).unwrap();
        let mods = lib.scan().unwrap();
        assert_eq!(mods.len(), 2);

        fs::remove_dir_all(lib.layout.mod_dir("Acheron", "Black")).unwrap();
        let mods = lib.scan().unwrap();
        assert_eq!(mods.len(), 1);
        assert_eq!(mods[0].character, "Firefly");

        let lib2 = Library::open(tmp.path()).unwrap();
        assert_eq!(lib2.list().unwrap().len(), 1);
    }

    #[test]
    fn add_folder_copies_and_indexes() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(&tmp.path().join("lib")).unwrap();

        let src = tmp.path().join("download/MyMod");
        fs::create_dir_all(src.join("textures")).unwrap();
        fs::write(src.join("mod.ini"), b"[Constants]").unwrap();
        fs::write(src.join("textures/a.dds"), b"dds").unwrap();

        let entry = lib.add_folder(&src, "Firefly", "MyMod").unwrap();
        assert_eq!(entry.character, "Firefly");
        assert!(lib
            .layout
            .mod_dir("Firefly", "MyMod")
            .join("mod.ini")
            .is_file());
        assert!(lib
            .layout
            .mod_dir("Firefly", "MyMod")
            .join("textures/a.dds")
            .is_file());

        assert!(lib.add_folder(&src, "bad/name", "x").is_err());
        assert!(lib.add_folder(&src, "Firefly", "..").is_err());
    }

    #[test]
    fn add_folder_rejects_overlapping_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(&tmp.path().join("lib")).unwrap();
        fs::create_dir_all(lib.layout.mod_dir("Firefly", "MyMod")).unwrap();
        fs::write(lib.layout.mod_dir("Firefly", "MyMod").join("mod.ini"), b"x").unwrap();

        // src 就是 dest
        assert!(lib
            .add_folder(&lib.layout.mod_dir("Firefly", "MyMod"), "Firefly", "MyMod")
            .is_err());
        // src 是 dest 的祖先
        assert!(lib
            .add_folder(&lib.layout.character_dir("Firefly"), "Firefly", "Sub")
            .is_err());
    }

    #[cfg(windows)]
    #[test]
    fn add_folder_skips_nested_junctions() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(&tmp.path().join("lib")).unwrap();
        let src = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        fs::write(src.path().join("mod.ini"), "[Constants]").unwrap();
        fs::write(other.path().join("external.txt"), "unmanaged").unwrap();
        let link = src.path().join("external");
        junction::create(other.path(), &link).unwrap();
        let added = lib.add_folder(src.path(), "Firefly", "Appearance");
        junction::delete(link).unwrap();
        added.unwrap();
        let dir = lib.layout.mod_dir("Firefly", "Appearance");
        assert!(dir.join("mod.ini").is_file());
        assert!(!dir.join("external").exists());
        assert_eq!(
            fs::read_to_string(other.path().join("external.txt")).unwrap(),
            "unmanaged"
        );
    }

    #[cfg(windows)]
    #[test]
    fn add_folder_rejects_junctions_in_managed_destination() {
        let temp = tempfile::tempdir().unwrap();
        let lib = Library::init(&temp.path().join("lib")).unwrap();
        let src = tempfile::tempdir().unwrap();
        fs::write(src.path().join("mod.ini"), "[Constants]").unwrap();
        let other = lib.layout.character_dir("Acheron");
        fs::create_dir_all(&other).unwrap();
        let link = lib.layout.character_dir("Firefly");
        junction::create(&other, &link).unwrap();
        let result = lib.add_folder(src.path(), "Firefly", "Appearance");
        junction::delete(link).unwrap();
        assert!(result.is_err(), "不能把资源写进链接指向的另一角色目录");
        assert_eq!(fs::read_dir(other).unwrap().count(), 0);
        assert!(lib.list().unwrap().is_empty());
    }

    #[cfg(windows)]
    #[ignore = "需要创建符号链接的特权（开发者模式/管理员），有权限时用 --ignored 运行"]
    #[test]
    fn add_folder_skips_symlinks() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(&tmp.path().join("lib")).unwrap();

        let outside = tmp.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), b"secret").unwrap();

        let src = tmp.path().join("src");
        fs::create_dir_all(&src).unwrap();
        fs::write(src.join("mod.ini"), b"[Constants]").unwrap();
        std::os::windows::fs::symlink_file(outside.join("secret.txt"), src.join("link.txt"))
            .unwrap();

        let entry = lib.add_folder(&src, "Firefly", "LinkTest").unwrap();
        assert_eq!(entry.name, "LinkTest");
        let dest = lib.layout.mod_dir("Firefly", "LinkTest");
        assert!(dest.join("mod.ini").is_file());
        assert!(!dest.join("link.txt").exists());
    }

    #[test]
    fn scan_skips_files_and_invalid_names() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();

        fs::create_dir_all(lib.layout.mod_dir("Firefly", "Summer")).unwrap();
        fs::write(lib.layout.mods_root().join("loose.txt"), b"x").unwrap();
        fs::write(lib.layout.character_dir("Firefly").join("note.txt"), b"x").unwrap();

        let mods = lib.scan().unwrap();
        assert_eq!(mods.len(), 1);
        assert_eq!(mods[0].character, "Firefly");
        assert_eq!(mods[0].name, "Summer");
    }

    #[test]
    fn scan_errors_when_mods_root_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        fs::create_dir_all(lib.layout.mod_dir("Firefly", "Summer")).unwrap();
        lib.scan().unwrap();
        assert_eq!(lib.list().unwrap().len(), 1);

        fs::remove_dir_all(lib.layout.mods_root()).unwrap();
        assert!(lib.scan().is_err());
        assert_eq!(lib.list().unwrap().len(), 1);
    }

    #[test]
    fn recovery_keeps_unowned_temporary_directories_and_in_use_workspaces() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let _first = Library::init(root).unwrap();
        let active = crate::scratch::Scratch::new(Some(root)).unwrap();
        let active_path = active.path().to_owned();
        fs::write(active.path().join("in-progress.zip"), b"keep").unwrap();
        let legacy = root.join("tmp/liquimod-backup-important");
        fs::create_dir(&legacy).unwrap();
        fs::write(legacy.join("user.ini"), b"keep").unwrap();
        let wrong = interrupted_scratch(root);
        fs::write(
            wrong.join(".liquimod-owner"),
            b"liquimod-work-00000000-0000-4000-8000-000000000000",
        )
        .unwrap();
        let _second = Library::open(root).unwrap();
        assert!(wrong.join("data/partial.txt").is_file());
        assert!(legacy.join("user.ini").is_file());
        assert!(active.path().join("in-progress.zip").is_file());
        drop(active);
        assert!(!active_path.parent().unwrap().exists());
    }

    #[cfg(windows)]
    #[test]
    fn temporary_junction_blocks_recovery_and_copy_without_touching_its_target() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("lib");
        let lib = Library::init(&root).unwrap();
        let src = tempfile::tempdir().unwrap();
        let other = root.join("assets");
        let file = other.join("liquimod-known/user.ini");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, b"keep").unwrap();
        let link = root.join("tmp");
        junction::create(&other, &link).unwrap();
        let copied = lib.add_folder(src.path(), "Firefly", "Appearance");
        let opened = Library::open(&root);
        junction::delete(link).unwrap();
        assert!(copied.is_err() && opened.is_err());
        assert_eq!(fs::read(file).unwrap(), b"keep");
        assert!(lib.list().unwrap().is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn recovery_rejects_interrupted_install_redirected_to_another_character() {
        let temp = tempfile::tempdir().unwrap();
        let lib = Library::init(temp.path()).unwrap();
        let other = lib.layout.mod_dir("Acheron", "Summer");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join(INSTALLING_MARKER), b"").unwrap();
        fs::write(other.join("user.ini"), b"keep").unwrap();
        let link = lib.layout.character_dir("Firefly");
        junction::create(other.parent().unwrap(), &link).unwrap();
        lib.db.op_begin("install", "mods/Firefly/Summer").unwrap();
        let result = lib.scan();
        junction::delete(link).unwrap();
        assert!(result.is_err());
        assert_eq!(fs::read(other.join("user.ini")).unwrap(), b"keep");
        assert_eq!(lib.db.pending_ops().unwrap().len(), 1);
        lib.scan().unwrap();
        assert!(lib.db.pending_ops().unwrap().is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn merging_over_a_nested_junction_keeps_the_previous_mod_intact() {
        let temp = tempfile::tempdir().unwrap();
        let lib = Library::init(temp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        let existing = lib.layout.mod_dir("Firefly", "Appearance");
        fs::create_dir_all(&existing).unwrap();
        fs::write(existing.join("user.ini"), b"old").unwrap();
        fs::write(src.path().join("user.ini"), b"new").unwrap();
        let other = tempfile::tempdir().unwrap();
        let link = existing.join("textures");
        junction::create(other.path(), &link).unwrap();
        let result = lib.add_folder(src.path(), "Firefly", "Appearance");
        junction::delete(link).unwrap();
        assert!(result.is_err());
        assert_eq!(fs::read(existing.join("user.ini")).unwrap(), b"old");
        assert_eq!(fs::read(src.path().join("user.ini")).unwrap(), b"new");
    }

    #[test]
    fn merge_preserves_existing_files_but_refuses_directory_file_collisions() {
        let temp = tempfile::tempdir().unwrap();
        let lib = Library::init(temp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        let existing = lib.layout.mod_dir("Firefly", "Appearance");
        fs::create_dir_all(existing.join("textures")).unwrap();
        fs::write(existing.join("user.ini"), b"keep").unwrap();
        fs::write(existing.join("textures/old.dds"), b"old").unwrap();
        fs::write(src.path().join("textures"), b"new").unwrap();
        assert!(lib.add_folder(src.path(), "Firefly", "Appearance").is_err());
        assert!(existing.join("textures/old.dds").exists());
        fs::rename(src.path().join("textures"), src.path().join("new.ini")).unwrap();
        lib.add_folder(src.path(), "Firefly", "Appearance").unwrap();
        assert_eq!(fs::read(existing.join("user.ini")).unwrap(), b"keep");
        assert_eq!(fs::read(existing.join("new.ini")).unwrap(), b"new");
    }

    fn interrupted_scratch(root: &Path) -> PathBuf {
        let name = format!("liquimod-work-{}", uuid::Uuid::new_v4());
        let work = root.join("tmp").join(&name);
        fs::create_dir_all(work.join("data")).unwrap();
        fs::write(work.join("data/partial.txt"), b"partial").unwrap();
        fs::write(work.join(".liquimod-owner"), name).unwrap();
        work
    }

    #[test]
    fn init_cleans_temp_dirs_on_startup() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("library");
        fs::create_dir_all(&root).unwrap();
        let temp_dir = interrupted_scratch(&root);

        Library::init(&root).unwrap();

        assert!(!temp_dir.exists());
    }

    #[test]
    fn scan_does_not_clean_active_temp_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let temp_dir = tmp.path().join("tmp/liquimod-active");
        fs::create_dir_all(&temp_dir).unwrap();

        lib.scan().unwrap();

        assert!(temp_dir.exists());
    }

    #[test]
    fn open_recovers_interrupted_install() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("library");
        let lib = Library::init(&root).unwrap();
        let destination = lib.layout.mod_dir("Firefly", "CrashedMod");
        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(destination.join("partial.txt"), b"partial").unwrap();
        std::fs::write(destination.join(".liquimod-installing"), b"").unwrap();
        let temp_dir = interrupted_scratch(&root);
        lib.db
            .op_begin("install", "mods/Firefly/CrashedMod")
            .unwrap();
        drop(lib);

        let recovered = Library::open(&root).unwrap();

        assert!(!destination.exists());
        assert!(!temp_dir.exists());
        assert!(recovered.db.pending_ops().unwrap().is_empty());
    }

    #[test]
    fn open_preserves_unmarked_interrupted_install_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("library");
        let lib = Library::init(&root).unwrap();
        let destination = lib.layout.mod_dir("Firefly", "ManualMod");
        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(destination.join("partial.txt"), b"partial").unwrap();
        lib.db
            .op_begin("install", "mods/Firefly/ManualMod")
            .unwrap();
        drop(lib);

        let recovered = Library::open(&root).unwrap();

        assert!(destination.exists());
        assert!(destination.join("partial.txt").is_file());
        assert!(recovered.db.pending_ops().unwrap().is_empty());
    }

    #[test]
    fn dir_stats_counts_files_and_bytes() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.bin"), vec![0u8; 100]).unwrap();
        std::fs::create_dir(tmp.path().join("sub")).unwrap();
        std::fs::write(tmp.path().join("sub/b.bin"), vec![0u8; 50]).unwrap();
        assert_eq!(dir_stats(tmp.path()), (150, 2));
    }

    #[test]
    fn dir_stats_missing_dir_returns_minus_one() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(dir_stats(&tmp.path().join("nope")), (-1, -1));
    }

    #[test]
    fn rename_mod_moves_dir_and_updates_db() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), b"x").unwrap();
        let m = lib.add_folder(src.path(), "A", "old").unwrap();
        let renamed = lib.rename_mod(m.id, "new").unwrap();
        assert_eq!(renamed.name, "new");
        assert!(lib.layout.mod_dir("A", "new").is_dir());
        assert!(!lib.layout.mod_dir("A", "old").exists());
    }

    #[test]
    fn rename_mod_rejects_conflict_and_invalid() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), b"x").unwrap();
        let m1 = lib.add_folder(src.path(), "A", "m1").unwrap();
        lib.add_folder(src.path(), "A", "m2").unwrap();
        assert!(matches!(
            lib.rename_mod(m1.id, "m2"),
            Err(crate::error::LiquiModError::DestinationExists { .. })
        ));
        assert!(matches!(
            lib.rename_mod(m1.id, "a/b"),
            Err(crate::error::LiquiModError::InvalidName(_))
        ));
        // 冲突失败后目录原样
        assert!(lib.layout.mod_dir("A", "m1").is_dir());
    }

    #[test]
    fn reassign_character_moves_dir_and_updates_db() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), b"x").unwrap();
        let m = lib.add_folder(src.path(), "Others", "KafkaDress").unwrap();
        let reassigned = lib.reassign_character(m.id, "Kafka").unwrap();
        assert_eq!(reassigned.character, "Kafka");
        assert_eq!(reassigned.name, "KafkaDress");
        assert!(lib.layout.mod_dir("Kafka", "KafkaDress").is_dir());
        assert!(!lib.layout.mod_dir("Others", "KafkaDress").exists());
    }

    #[test]
    fn reassign_character_rejects_conflict_and_invalid() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), b"x").unwrap();
        let m1 = lib.add_folder(src.path(), "Others", "Mod1").unwrap();
        lib.add_folder(src.path(), "Kafka", "Mod1").unwrap();
        assert!(matches!(
            lib.reassign_character(m1.id, "Kafka"),
            Err(crate::error::LiquiModError::DestinationExists { .. })
        ));
        assert!(matches!(
            lib.reassign_character(m1.id, "bad/char/name"),
            Err(crate::error::LiquiModError::InvalidName(_))
        ));
    }

    #[test]
    fn failed_combined_scan_rolls_back_index_before_cleaning_thumbnails() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let old = lib.layout.mod_dir("A", "old");
        fs::create_dir_all(&old).unwrap();
        let before = lib.scan().unwrap();
        let thumbs = tmp.path().join("thumbs");
        fs::create_dir(&thumbs).unwrap();
        let cached = thumbs.join(format!("{}.jpg", before[0].id));
        fs::write(&cached, b"cached").unwrap();
        fs::remove_dir(old).unwrap();
        fs::create_dir_all(lib.layout.mod_dir("B", "new")).unwrap();
        let external = tempfile::tempdir().unwrap();
        let source = external.path().join("C/ext");
        fs::create_dir_all(&source).unwrap();
        fs::write(source.join("mod.ini"), b"external").unwrap();
        let roots = [external.path().to_path_buf()];
        let game = crate::games::hsr::Hsr::shared();

        // 删除缺失条目是最后一批操作，此时两种来源的新增条目都已写入事务。
        let connection = rusqlite::Connection::open(lib.layout.db_path()).unwrap();
        connection
            .execute_batch(
                "CREATE TRIGGER fail_delete BEFORE DELETE ON mods
             BEGIN SELECT RAISE(ABORT, 'injected delete failure'); END;",
            )
            .unwrap();
        let err = lib.scan_with_sources(&roots, game).unwrap_err();
        assert!(err.to_string().contains("injected delete failure"));
        assert_eq!(lib.list().unwrap(), before);
        assert_eq!(fs::read(&cached).unwrap(), b"cached");
        assert_eq!(fs::read(source.join("mod.ini")).unwrap(), b"external");
        connection
            .execute_batch("DROP TRIGGER fail_delete")
            .unwrap();

        let after = lib.scan_with_sources(&roots, game).unwrap();
        assert_eq!(after.len(), 2);
        assert_eq!(after[0].name, "new");
        assert_eq!(after[1].storage_kind, ModStorageKind::External);
        assert_eq!(after[1].size_bytes, 8);
        assert!(!cached.exists());
        lib.db.verify_integrity().unwrap();
    }

    #[test]
    fn unchanged_scan_preserves_revision_and_manual_metadata() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let root = lib.layout.mod_dir("A", "m");
        std::fs::create_dir_all(root.join("01_Base")).unwrap();
        std::fs::create_dir_all(root.join("02_Alt")).unwrap();
        std::fs::write(root.join("mod.ini"), b"abc").unwrap();
        let id = lib.scan().unwrap()[0].id;
        let category = lib.db.create_category("custom").unwrap();
        lib.db.set_mod_category(id, Some(category)).unwrap();
        lib.db.set_mod_note(id, Some("user note")).unwrap();
        lib.db.set_mod_favorite(id, true).unwrap();
        lib.db.set_active_variant(id, Some("02_Alt")).unwrap();
        lib.db.set_enabled(id, true).unwrap();
        let before = lib.list().unwrap();
        let revision = lib.db.migration_revision().unwrap();
        assert_eq!(lib.scan().unwrap(), before);
        assert_eq!(lib.db.migration_revision().unwrap(), revision);

        std::fs::write(root.join("new.buf"), b"1234").unwrap();
        std::fs::remove_dir(root.join("02_Alt")).unwrap();
        let mut expected = before[0].clone();
        expected.size_bytes = 7;
        expected.file_count = 2;
        expected.active_variant = Some("01_Base".into());
        assert_eq!(lib.scan().unwrap(), vec![expected]);
        assert_ne!(lib.db.migration_revision().unwrap(), revision);
    }

    #[test]
    fn external_rescan_only_writes_changes_and_keeps_colliding_managed_folder_separate() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let sources = tempfile::tempdir().unwrap();
        let root = sources.path().join("A/m");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("mod.ini"), b"abc").unwrap();
        let roots = [sources.path().to_path_buf()];
        let game = crate::games::hsr::Hsr::shared();
        assert_eq!(lib.scan_external_sources(&roots, game).unwrap(), 1);
        let before = lib.list().unwrap();
        let revision = lib.db.migration_revision().unwrap();
        std::fs::create_dir_all(lib.layout.mod_dir("A", "m")).unwrap();
        assert_eq!(lib.scan_external_sources(&roots, game).unwrap(), 0);
        assert_eq!(lib.scan().unwrap(), before);
        assert_eq!(lib.db.migration_revision().unwrap(), revision);

        std::fs::write(root.join("mod.ini"), b"abcde").unwrap();
        assert_eq!(lib.scan_external_sources(&roots, game).unwrap(), 0);
        assert_eq!(lib.db.get_mod(before[0].id).unwrap().size_bytes, 5);
        assert_ne!(lib.db.migration_revision().unwrap(), revision);
    }

    #[test]
    fn scan_updates_stats() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let dir = lib.layout.mod_dir("A", "m1");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("f.bin"), vec![0u8; 42]).unwrap();
        lib.scan().unwrap();
        let m = &lib.list().unwrap()[0];
        assert_eq!((m.size_bytes, m.file_count), (42, 1));
    }

    #[test]
    fn incomplete_scan_keeps_previous_stats_and_variant_selection() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let id = lib.db.upsert_mod("A", "m", "mods/A/m").unwrap();
        lib.db.update_stats(id, 84, 2).unwrap();
        lib.db.set_active_variant(id, Some("02_Blue")).unwrap();
        let current = lib.db.get_mod(id).unwrap();
        ScannedMod::read(&tmp.path().join("missing"))
            .sync(&lib.db, id, Some(&current))
            .unwrap();
        assert_eq!(lib.db.get_mod(id).unwrap(), current);
    }

    #[test]
    fn scan_uses_only_top_level_variants_and_the_same_order_as_deployment() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let root = lib.layout.mod_dir("A", "m");
        for dir in ["textures/01_nested", "Option B", "06_Red", "Option A"] {
            fs::create_dir_all(root.join(dir)).unwrap();
            fs::write(root.join(dir).join("asset.dds"), b"texture").unwrap();
        }
        let entry = lib.scan().unwrap().remove(0);
        assert_eq!(
            entry.active_variant,
            crate::variants::active_variant_name(&root, None)
        );
        assert_eq!(entry.active_variant.as_deref(), Some("06_Red"));
        assert_eq!((entry.size_bytes, entry.file_count), (28, 4));
    }

    #[test]
    fn refresh_stats_preserves_old_values_on_failure() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let id = lib.db.upsert_mod("A", "m", "mods/A/m").unwrap();
        lib.db.update_stats(id, 999, 9).unwrap();
        // 路径不存在 → 统计失败，保留旧值
        refresh_stats(&lib.db, id, &tmp.path().join("nope")).unwrap();
        let m = lib.db.get_mod(id).unwrap();
        assert_eq!((m.size_bytes, m.file_count), (999, 9));
    }

    #[test]
    fn refresh_stats_overwrites_on_success() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let id = lib.db.upsert_mod("A", "m", "mods/A/m").unwrap();
        lib.db.update_stats(id, 999, 9).unwrap();
        let dir = lib.layout.mod_dir("A", "m");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("f.bin"), vec![0u8; 42]).unwrap();
        // 统计成功 → 覆盖旧值
        refresh_stats(&lib.db, id, &dir).unwrap();
        let m = lib.db.get_mod(id).unwrap();
        assert_eq!((m.size_bytes, m.file_count), (42, 1));
    }

    #[test]
    fn add_folder_sets_stats_immediately() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), vec![0u8; 7]).unwrap();
        let m = lib.add_folder(src.path(), "A", "m1").unwrap();
        assert!((m.size_bytes, m.file_count) != (-1, -1));
        let got = lib.db.get_mod(m.id).unwrap();
        assert!((got.size_bytes, got.file_count) != (-1, -1));
    }

    #[test]
    fn external_folder_is_not_copied_and_survives_offline_scan() {
        let tmp = tempfile::tempdir().unwrap();
        let source_parent = tempfile::tempdir().unwrap();
        let source = source_parent.path().join("SummerExternal");
        std::fs::create_dir_all(&source).unwrap();
        std::fs::write(source.join("mod.ini"), b"[Constants]").unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let entry = lib
            .add_external_folder(&source, "Firefly", "SummerExternal")
            .unwrap();
        assert_eq!(entry.storage_kind, ModStorageKind::External);
        assert_eq!(
            lib.entry_source_dir(&entry).unwrap(),
            source.canonicalize().unwrap()
        );
        assert!(!lib.layout.mod_dir("Firefly", "SummerExternal").exists());

        std::fs::remove_dir_all(&source).unwrap();
        lib.scan().unwrap();
        let offline = lib.db.get_mod(entry.id).unwrap();
        assert_eq!(offline.storage_kind, ModStorageKind::External);
        assert!(lib.entry_source_dir(&offline).is_err());
    }

    #[test]
    fn external_rename_and_reassign_only_change_metadata() {
        let tmp = tempfile::tempdir().unwrap();
        let source = tempfile::tempdir().unwrap();
        std::fs::write(source.path().join("mod.ini"), b"x").unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let entry = lib
            .add_external_folder(source.path(), "Others", "External")
            .unwrap();
        let renamed = lib.rename_mod(entry.id, "External Renamed").unwrap();
        let reassigned = lib.reassign_character(entry.id, "Kafka").unwrap();
        assert_eq!(renamed.source_path, reassigned.source_path);
        assert_eq!(reassigned.character, "Kafka");
        assert_eq!(reassigned.name, "External Renamed");
        assert!(source.path().join("mod.ini").is_file());
    }

    #[test]
    fn scan_external_sources_skips_duplicate_names_without_failing() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = Library::init(tmp.path()).unwrap();
        let roots = tempfile::tempdir().unwrap();
        let first_root = roots.path().join("first");
        let second_root = roots.path().join("second");
        let first = first_root.join("DupMod");
        let second = second_root.join("DupMod");
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        std::fs::write(first.join("mod.ini"), b"a").unwrap();
        std::fs::write(second.join("mod.ini"), b"b").unwrap();

        let discovered = lib
            .scan_external_sources(&[first_root, second_root], crate::games::hsr::Hsr::shared())
            .unwrap();

        assert_eq!(discovered, 1);
        assert_eq!(lib.db.list_mods().unwrap().len(), 1);
    }
}
