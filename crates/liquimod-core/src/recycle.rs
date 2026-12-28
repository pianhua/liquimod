//! 仅处理托管内容。回收目录与 mods 同卷，通过一次 rename 切换，崩溃恢复只补交索引。
use crate::db::{recycle::Record, Database};
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::library::{Library, INSTALL_LOCK};
use crate::models::{ModEntry, ModStorageKind};
use crate::paths::{is_valid_segment, LibraryLayout};
use crate::safe_path::{ensure_contained, is_link};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const BIN: &str = ".liquimod-recycle";
const UNSAFE: &str = "目录归属不明、存在链接或文件类型异常，已停止操作";
const CHANGED: &str = "回收目录内容已变化，请先检查文件";
const CONFLICT: &str = "原位置已有同名 Mod，请先重命名或移走同名项";
const MISSING: &str = "回收目录不存在，请检查仓库";
type Manifest = BTreeMap<String, Option<String>>;

#[derive(Serialize, Debug)]
pub struct BinItem {
    pub token: String,
    pub character: String,
    pub name: String,
    pub deleted_at: i64,
    pub size_bytes: i64,
    pub file_count: i64,
    pub problem: Option<String>,
    pub can_purge: bool,
}

fn exists(dir: &Path) -> Result<bool> {
    match fs::symlink_metadata(dir) {
        Ok(m) if !is_link(&m) && m.is_dir() => Ok(true),
        Ok(_) => Err(Invalid(UNSAFE)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

/// 校验每一级，包含仍然落在仓库内、但指向另一条目的 Junction。
fn checked(root: &Path, relative: &Path) -> Result<PathBuf> {
    let path = ensure_contained(root, relative).map_err(|_| Invalid(UNSAFE))?;
    let mut current = root.to_owned();
    if !exists(&current)? {
        return Err(Invalid(UNSAFE));
    }
    for part in relative.iter() {
        current.push(part);
        if !exists(&current)? {
            break;
        }
    }
    Ok(path)
}

fn original(layout: &LibraryLayout, m: &ModEntry) -> Result<PathBuf> {
    if m.storage_kind != ModStorageKind::Managed
        || m.source_path.is_some()
        || !is_valid_segment(&m.character)
        || !is_valid_segment(&m.name)
    {
        return Err(Invalid(UNSAFE));
    }
    let rel = Path::new("mods").join(&m.character).join(&m.name);
    if Path::new(&m.rel_path) != rel {
        return Err(Invalid(UNSAFE));
    }
    checked(&layout.root, &rel)
}

fn archived(layout: &LibraryLayout, token: &str) -> Result<PathBuf> {
    if uuid::Uuid::parse_str(token).is_err() || token.len() != 36 {
        return Err(Invalid(UNSAFE));
    }
    checked(&layout.root, &Path::new(BIN).join(token))
}

fn manifest(dir: &Path) -> Result<Manifest> {
    if !exists(dir)? {
        return Err(Invalid(MISSING));
    }
    let mut map = Manifest::new();
    let mut todo = vec![dir.to_owned()];
    while let Some(current) = todo.pop() {
        if !exists(&current)? {
            return Err(Invalid(CHANGED));
        }
        for entry in fs::read_dir(current)? {
            let path = entry?.path();
            let rel = path.strip_prefix(dir).map_err(|_| Invalid(UNSAFE))?;
            let name = rel.to_str().ok_or(Invalid(UNSAFE))?.replace('\\', "/");
            let info = fs::symlink_metadata(&path)?;
            if is_link(&info)
                || rel.components().count() > 128
                || !rel
                    .iter()
                    .all(|part| part.to_str().is_some_and(is_valid_segment))
            {
                return Err(Invalid(UNSAFE));
            }
            let sha = if info.is_dir() {
                todo.push(path);
                None
            } else if info.is_file() {
                let mut file = fs::File::open(&path)?;
                let mut digest = Sha256::new();
                std::io::copy(&mut file, &mut digest)?;
                Some(format!("{:x}", digest.finalize()))
            } else {
                return Err(Invalid(UNSAFE));
            };
            if map.insert(name, sha).is_some() {
                return Err(Invalid(UNSAFE));
            }
        }
    }
    Ok(map)
}

fn verified(db: &Database, token: &str, dir: &Path, purge: bool) -> Result<Manifest> {
    let before: Manifest =
        serde_json::from_str(&db.bin_manifest(token)?).map_err(|_| Invalid(CHANGED))?;
    let actual = manifest(dir)?;
    // 文件占用或退出可能中断逐项删除。再次明确确认后只允许清理完整清单的原样子集。
    if (!purge && actual.len() != before.len())
        || actual
            .iter()
            .any(|(path, hash)| before.get(path) != Some(hash))
    {
        return Err(Invalid(CHANGED));
    }
    Ok(actual)
}

fn check_restore(layout: &LibraryLayout, db: &Database, m: &ModEntry) -> Result<PathBuf> {
    let target = original(layout, m)?;
    if db.name_taken(&m.character, &m.name, -1)? || target.try_exists()? {
        return Err(Invalid(CONFLICT));
    }
    Ok(target)
}

fn describe(layout: &LibraryLayout, db: &Database, r: Record) -> BinItem {
    let m = r.snapshot.entry;
    let valid = archived(layout, &r.token)
        .and_then(|p| exists(&p))
        .and_then(|present| {
            if !present {
                Err(Invalid(MISSING))
            } else if r.phase != "stored" {
                Err(Invalid("上次操作尚未完成，请重新扫描"))
            } else {
                Ok(())
            }
        });
    let can_purge = valid.is_ok();
    let problem = valid
        .and_then(|_| check_restore(layout, db, &m))
        .err()
        .map(|e| e.to_string());
    BinItem {
        token: r.token,
        name: m.name,
        character: m.character,
        size_bytes: m.size_bytes,
        file_count: m.file_count,
        deleted_at: r.deleted_at,
        problem,
        can_purge,
    }
}

fn rename(db: &Database, token: &str, from: &Path, to: &Path) -> Result<()> {
    if to.try_exists()? || fs::rename(from, to).is_err() {
        db.finish_bin(token, false)?;
        return Err(Invalid("目录移动失败，原位置可能已被占用，请刷新后重试"));
    }
    db.finish_bin(token, true)
}

impl Library {
    pub fn list_bin(&self) -> Result<Vec<BinItem>> {
        Ok(self
            .db
            .bin_records(false)?
            .into_iter()
            .map(|r| describe(&self.layout, &self.db, r))
            .collect())
    }

    /// 启用的项目须先通过 Deployer::disable 完成部署对账。
    pub fn recycle_mod(&self, id: i64) -> Result<()> {
        let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let entry = self.db.get_mod(id)?;
        if entry.enabled {
            return Err(Invalid("请先停用 Mod"));
        }
        let src = original(&self.layout, &entry)?;
        if !exists(&src)? {
            return Err(Invalid("原始目录不存在，请先重新扫描"));
        }
        let token = uuid::Uuid::new_v4().to_string();
        let dest = archived(&self.layout, &token)?;
        let root = dest.parent().ok_or(Invalid(UNSAFE))?;
        if !exists(root)? {
            fs::create_dir(root)?;
        }
        let files = manifest(&src)?;
        let json = serde_json::to_string(&files).map_err(|_| Invalid("无法记录文件清单"))?;
        if exists(&archived(&self.layout, &token)?)? {
            return Err(Invalid(UNSAFE));
        }
        self.db.begin_put(entry, &token, &json)?;
        rename(&self.db, &token, &src, &dest)?;
        crate::thumbs::remove_thumbnail(&self.layout.root, id);
        Ok(())
    }

    pub fn restore_mod(&self, token: &str) -> Result<()> {
        let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let record = self.db.bin_record(token)?;
        let m = &record.snapshot.entry;
        let src = archived(&self.layout, token)?;
        let dest = check_restore(&self.layout, &self.db, m)?;
        verified(&self.db, token, &src, false)?;
        let parent = dest.parent().ok_or(Invalid(UNSAFE))?;
        if !exists(parent)? {
            fs::create_dir(parent)?;
        }
        check_restore(&self.layout, &self.db, m)?;
        self.db.begin_bin_action(token, "restore")?;
        rename(&self.db, token, &src, &dest)?;
        crate::thumbs::remove_thumbnail(&self.layout.root, m.id);
        Ok(())
    }

    pub fn purge_mod(&self, token: &str, confirmed_name: &str) -> Result<()> {
        let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let record = self.db.bin_record(token)?;
        if record.snapshot.entry.name != confirmed_name {
            return Err(Invalid("确认名称不一致"));
        }
        let dir = archived(&self.layout, token)?;
        let contents = verified(&self.db, token, &dir, true)?;
        self.db.begin_bin_action(token, "purge")?;
        // 只删除已验明的路径。对新出现的文件及非空目录保留原状。
        let removed = (|| -> Result<()> {
            for (relative, sha) in contents.iter().rev() {
                let path =
                    ensure_contained(&dir, Path::new(relative)).map_err(|_| Invalid(UNSAFE))?;
                let meta = fs::symlink_metadata(&path)?;
                if is_link(&meta) {
                    return Err(Invalid(UNSAFE));
                }
                match sha {
                    Some(_) if meta.is_file() => fs::remove_file(path)?,
                    None if meta.is_dir() => fs::remove_dir(path)?,
                    _ => return Err(Invalid(UNSAFE)),
                }
            }
            fs::remove_dir(&dir)?;
            Ok(())
        })();
        self.db.finish_bin(token, removed.is_ok())?;
        removed
    }
}

pub(crate) fn recover(layout: &LibraryLayout, db: &Database) -> Result<()> {
    let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for r in db.bin_records(true)? {
        let stored = archived(layout, &r.token)?;
        let in_bin = exists(&stored)?;
        let committed = if r.phase == "purge" {
            !in_bin
        } else {
            let active = original(layout, &r.snapshot.entry)?;
            if in_bin == exists(&active)? {
                return Err(Invalid("回收中断，目录状态不明确，已保留两侧数据"));
            }
            verified(db, &r.token, if in_bin { &stored } else { &active }, false)?;
            (r.phase == "put") == in_bin
        };
        db.finish_bin(&r.token, committed)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
