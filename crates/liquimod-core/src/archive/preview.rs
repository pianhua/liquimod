//! 单个来源的限额分析。整批逐项处理，避免同时展开多份压缩包。
use super::install::PreparedInstall;
use super::MAX_EXTRACT_ENTRIES;
use crate::error::{LiquiModError, Result};
use crate::games::matching::{Evidence, ImportCandidate, Matcher};
use crate::games::{Game, MAX_FILE_BYTES, MAX_TOTAL_BYTES};
use serde::Serialize;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::path::Path;
use xxhash_rust::xxh3::Xxh3;

#[derive(Debug, Serialize)]
pub struct ImportPreview {
    pub name: String,
    pub folder: bool,
    pub stamp: String,
    pub candidates: Vec<ImportCandidate>,
    pub warnings: Vec<String>,
}

fn checked_metadata(path: &Path) -> Result<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    if crate::safe_path::is_link(&meta) || !(meta.is_dir() || meta.is_file()) {
        return Err(LiquiModError::ImportReview(
            "来源含有链接或特殊文件，请选择普通文件夹或压缩包",
        ));
    }
    Ok(meta)
}

struct Scan {
    matcher: Option<Matcher>,
    stamp: Xxh3,
    folder: bool,
    remaining: usize,
    entries: usize,
    files: usize,
}

impl Scan {
    fn visit(&mut self, dir: &Path, depth: usize) -> Result<()> {
        if depth > 64 {
            return Err(LiquiModError::ImportReview(
                "文件夹层级过深，请选择更具体的 Mod 目录",
            ));
        }
        let mut entries = Vec::new();
        for entry in fs::read_dir(dir)? {
            self.entries += 1;
            if self.entries > MAX_EXTRACT_ENTRIES {
                return Err(LiquiModError::ImportReview(
                    "文件数量超过安全上限，请分开导入",
                ));
            }
            entries.push(entry?);
        }
        entries.sort_by_key(|entry| entry.file_name());
        for entry in entries {
            let path = entry.path();
            let meta = checked_metadata(&path)?;
            let name = entry.file_name();
            if !name.to_str().is_some_and(crate::paths::is_valid_segment) {
                return Err(LiquiModError::InvalidName(
                    name.to_string_lossy().into_owned(),
                ));
            }
            // 解压产生的修改时间每次可能不同。内部文件名和大小仍需参与复查。
            (depth, &name, meta.is_dir(), meta.len()).hash(&mut self.stamp);
            if self.folder {
                meta.modified()?.hash(&mut self.stamp);
            }
            if let Some(matcher) = &mut self.matcher {
                matcher.record(Evidence::Path, &name.to_string_lossy());
            }
            if meta.is_dir() {
                self.visit(&path, depth + 1)?;
                continue;
            }
            self.files += 1;
            if self.remaining == 0 || meta.len() > MAX_FILE_BYTES {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|v| v.to_str())
                .unwrap_or_default();
            let evidence = match ext.to_ascii_lowercase().as_str() {
                "ini" => Evidence::Ini,
                "txt" | "json" => Evidence::Text,
                _ => continue,
            };
            let mut bytes = Vec::new();
            fs::File::open(&path)?
                .take(MAX_FILE_BYTES.min(self.remaining as u64))
                .read_to_end(&mut bytes)?;
            self.remaining -= bytes.len();
            bytes.hash(&mut self.stamp);
            if let Some(matcher) = &mut self.matcher {
                matcher.record(evidence, &String::from_utf8_lossy(&bytes));
            }
        }
        Ok(())
    }
}

/// 分析时传入图鉴，执行前省略图鉴并核对原始来源的变更标记。
/// 标记用于检测两次选择间的常见文件变更，不代替解压和路径检查。
pub fn prepare_import(
    path: &Path,
    password: Option<&str>,
    passwords: Vec<String>,
    game: Option<&dyn Game>,
) -> Result<Option<(PreparedInstall, ImportPreview)>> {
    let meta = checked_metadata(path)?;
    let folder = meta.is_dir();
    let mut scan = Scan {
        matcher: game.map(Matcher::new).transpose()?,
        stamp: Xxh3::new(),
        folder,
        remaining: MAX_TOTAL_BYTES,
        entries: 0,
        files: 0,
    };
    (path.canonicalize()?, folder, meta.len(), meta.modified()?).hash(&mut scan.stamp);
    let prepared = if folder {
        PreparedInstall::folder(path)?
    } else if let Some(archive) = PreparedInstall::archive(path, password, passwords, None)? {
        archive
    } else {
        return Ok(None);
    };
    if let Some(matcher) = &mut scan.matcher {
        matcher.record(Evidence::Name, &prepared.name);
    }
    scan.visit(if folder { path } else { prepared.scan_root() }, 0)?;
    if scan.files == 0 {
        return Err(LiquiModError::ImportReview(
            "来源为空，请选择包含 Mod 文件的目录或压缩包",
        ));
    }
    let after = checked_metadata(path)?;
    if meta.modified()? != after.modified()?
        || meta.len() != after.len()
        || folder != after.is_dir()
    {
        return Err(LiquiModError::ImportReview("来源已变更，请重新分析"));
    }
    let preview = ImportPreview {
        name: prepared.name.clone(),
        folder,
        stamp: format!("{:016x}", scan.stamp.finish()),
        candidates: scan.matcher.map(Matcher::finish).unwrap_or_default(),
        warnings: prepared.warnings.clone(),
    };
    Ok(Some((prepared, preview)))
}
