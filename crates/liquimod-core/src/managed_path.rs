//! 托管目录必须与索引的角色、名称完全对应，已存在的路径各级都必须是普通目录。
use crate::error::{LiquiModError::LibraryChange as Invalid, Result};
use crate::models::{ModEntry, ModStorageKind};
use crate::paths::{is_valid_segment, LibraryLayout};
use crate::safe_path::{ensure_contained, is_link};
use std::fs;
use std::path::{Path, PathBuf};

pub(crate) const UNSAFE: &str = "目录归属不明、存在链接或文件类型异常，已停止操作";

pub(crate) fn exists(dir: &Path) -> Result<bool> {
    match fs::symlink_metadata(dir) {
        Ok(m) if !is_link(&m) && m.is_dir() => Ok(true),
        Ok(_) => Err(Invalid(UNSAFE)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

/// 校验每一级，包含仍然落在仓库内、但指向另一条目的 Junction。
pub(crate) fn checked(root: &Path, relative: &Path) -> Result<PathBuf> {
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

/// 删除或合并已有目录前，逐项确认目录树不含链接和特殊文件。
pub(crate) fn ordinary_tree(root: &Path) -> Result<()> {
    let mut dirs = vec![root.to_owned()];
    while let Some(dir) = dirs.pop() {
        if !exists(&dir)? {
            return Err(Invalid(UNSAFE));
        }
        for entry in fs::read_dir(dir)? {
            let path = entry?.path();
            let info = fs::symlink_metadata(&path)?;
            if is_link(&info) {
                return Err(Invalid(UNSAFE));
            }
            if info.is_dir() {
                dirs.push(path);
            } else if !info.is_file() {
                return Err(Invalid(UNSAFE));
            }
        }
    }
    Ok(())
}

pub(crate) fn original(layout: &LibraryLayout, m: &ModEntry) -> Result<PathBuf> {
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
