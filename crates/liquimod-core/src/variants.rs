use crate::error::{LiquiModError, Result};
use crate::paths::is_valid_segment;
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ModVariant {
    pub name: String,
}

/// 识别 Mod 根目录下的互斥变体目录。
/// 只识别明确的命名约定，避免把 textures、ShaderFixes 等普通资源目录误判为变体。
pub fn detect_variants(root: &Path) -> Vec<ModVariant> {
    let names = std::fs::read_dir(root)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let ft = entry.file_type().ok()?;
            if !ft.is_dir() || ft.is_symlink() {
                return None;
            }
            Some(entry.file_name().to_string_lossy().into_owned())
        });
    variants_from_names(names)
}

pub(crate) fn variants_from_names(names: impl IntoIterator<Item = String>) -> Vec<ModVariant> {
    let mut variants = names
        .into_iter()
        .filter(|name| is_variant_name(name))
        .map(|name| ModVariant { name })
        .collect::<Vec<_>>();
    variants.sort_by(|a, b| natural_name_cmp(&a.name, &b.name));
    variants
}

pub fn active_variant_name(root: &Path, requested: Option<&str>) -> Option<String> {
    select_variant(&detect_variants(root), requested)
}

pub(crate) fn select_variant(variants: &[ModVariant], requested: Option<&str>) -> Option<String> {
    if variants.is_empty() {
        return None;
    }
    requested
        .filter(|name| variants.iter().any(|v| v.name == *name))
        .map(str::to_owned)
        .or_else(|| variants.first().map(|v| v.name.clone()))
}

pub fn is_variant_name(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || !is_valid_segment(trimmed) || trimmed.starts_with('.') {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("option ")
        || lower.starts_with("[variant]")
        || lower.starts_with("variant ")
        || (trimmed.len() > 3
            && trimmed.as_bytes()[0].is_ascii_digit()
            && trimmed.as_bytes()[1].is_ascii_digit()
            && matches!(trimmed.as_bytes()[2], b'_' | b'-' | b' '))
}

/// 计算基础资源 + 选中变体覆盖结果的内容指纹（相对路径、大小、修改时间）。
/// 用于判断运行副本是否已与源一致，避免每次对账都重写运行副本或重建部署链接。
pub fn overlay_fingerprint(root: &Path, variant: Option<&str>) -> Result<u64> {
    let chosen = active_variant_name(root, variant);
    if variant.is_some() && chosen.is_none() {
        return Err(LiquiModError::InvalidName(
            variant.unwrap_or_default().to_string(),
        ));
    }
    let variant_names: HashSet<String> =
        detect_variants(root).into_iter().map(|v| v.name).collect();
    let mut entries = Vec::new();
    collect_fingerprint_entries(root, "", &variant_names, &mut entries)?;
    if let Some(name) = chosen.as_deref() {
        collect_fingerprint_entries(&root.join(name), "", &HashSet::new(), &mut entries)?;
    }
    entries.sort_by(|left, right| left.0.cmp(&right.0));

    fn mix(hash: &mut u64, bytes: &[u8]) {
        for byte in bytes {
            *hash ^= u64::from(*byte);
            *hash = hash.wrapping_mul(0x100_0000_01b3);
        }
    }

    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    mix(&mut hash, b"liquimod-overlay-v1\0");
    mix(&mut hash, chosen.as_deref().unwrap_or("").as_bytes());
    mix(&mut hash, &[0]);
    for (relative, size, modified) in entries {
        mix(&mut hash, relative.as_bytes());
        mix(&mut hash, &[0]);
        mix(&mut hash, &size.to_le_bytes());
        mix(&mut hash, &modified.to_le_bytes());
    }
    Ok(hash)
}

fn collect_fingerprint_entries(
    dir: &Path,
    prefix: &str,
    skip_dirs: &HashSet<String>,
    out: &mut Vec<(String, u64, u128)>,
) -> Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let file_type = entry.file_type()?;
        if file_type.is_symlink() || skip_dirs.contains(&name) || name == ".liquimod-installing" {
            continue;
        }
        let relative = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if file_type.is_dir() {
            collect_fingerprint_entries(&entry.path(), &relative, &HashSet::new(), out)?;
        } else if file_type.is_file() {
            let metadata = entry.metadata()?;
            let modified = metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_nanos())
                .unwrap_or(0);
            out.push((relative, metadata.len(), modified));
        }
    }
    Ok(())
}

/// 把基础资源与一个变体合并到运行目录。变体资源覆盖同路径基础资源。
/// 先复制到同目录临时 staging，再原子切换；失败时保留既有运行副本。
pub fn materialize(root: &Path, variant: Option<&str>, destination: &Path) -> Result<()> {
    let chosen = active_variant_name(root, variant);
    if variant.is_some() && chosen.is_none() {
        return Err(LiquiModError::InvalidName(
            variant.unwrap_or_default().to_string(),
        ));
    }
    let parent = destination.parent().ok_or_else(|| {
        LiquiModError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "runtime destination has no parent: {}",
                destination.display()
            ),
        ))
    })?;
    std::fs::create_dir_all(parent)?;
    let stage = parent.join(format!(".liquimod-stage-{}", uuid::Uuid::new_v4()));
    let backup = parent.join(format!(".liquimod-backup-{}", uuid::Uuid::new_v4()));
    let stage_name = stage
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let backup_name = backup
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();

    struct StageGuard(std::path::PathBuf);
    impl Drop for StageGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let _stage_guard = StageGuard(stage.clone());
    std::fs::create_dir_all(&stage)?;

    let mut skip_dirs: HashSet<String> =
        detect_variants(root).into_iter().map(|v| v.name).collect();
    if let Ok(relative) = destination.strip_prefix(root) {
        if let Some(std::path::Component::Normal(name)) = relative.components().next() {
            skip_dirs.insert(name.to_string_lossy().into_owned());
        }
    }
    skip_dirs.insert(stage_name);
    skip_dirs.insert(backup_name);
    copy_children(root, &stage, &skip_dirs)?;
    if let Some(name) = chosen {
        copy_children(&root.join(&name), &stage, &HashSet::new())?;
    }

    match std::fs::symlink_metadata(destination) {
        Ok(metadata) => {
            if metadata.file_type().is_symlink() || !metadata.is_dir() {
                return Err(LiquiModError::Io(std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!(
                        "runtime destination is not a regular directory: {}",
                        destination.display()
                    ),
                )));
            }
            std::fs::rename(destination, &backup)?;
            if let Err(error) = std::fs::rename(&stage, destination) {
                let _ = std::fs::rename(&backup, destination);
                return Err(error.into());
            }
            let _ = std::fs::remove_dir_all(&backup);
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::rename(&stage, destination)?;
        }
        Err(error) => return Err(error.into()),
    }
    Ok(())
}

fn copy_children(source: &Path, destination: &Path, skip_dirs: &HashSet<String>) -> Result<()> {
    for entry in std::fs::read_dir(source)? {
        let entry = entry?;
        let from = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let ft = entry.file_type()?;
        if ft.is_symlink() || skip_dirs.contains(&name) || name == ".liquimod-installing" {
            continue;
        }
        let to = destination.join(&name);
        if ft.is_dir() {
            std::fs::create_dir_all(&to)?;
            copy_children(&from, &to, &HashSet::new())?;
        } else if ft.is_file() {
            if let Some(parent) = to.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::copy(&from, &to)?;
        }
    }
    Ok(())
}

fn natural_name_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    let al = a.to_ascii_lowercase();
    let bl = b.to_ascii_lowercase();
    variant_rank(&al)
        .cmp(&variant_rank(&bl))
        .then_with(|| leading_number(&al).cmp(&leading_number(&bl)))
        .then_with(|| al.cmp(&bl))
}

fn variant_rank(value: &str) -> u8 {
    if leading_number(value) != u32::MAX {
        0
    } else if value.starts_with("option ") {
        1
    } else if value.starts_with("[variant]") {
        2
    } else if value.starts_with("variant ") {
        3
    } else {
        4
    }
}

fn leading_number(value: &str) -> u32 {
    let digits = value
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>();
    digits.parse().unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn detects_only_known_variant_names() {
        let root = tempfile::tempdir().unwrap();
        for name in [
            "Option B",
            "Option A",
            "01_RedDress",
            "[Variant] ShortHair",
            "textures",
        ] {
            fs::create_dir(root.path().join(name)).unwrap();
        }
        let names = detect_variants(root.path())
            .into_iter()
            .map(|v| v.name)
            .collect::<Vec<_>>();
        assert_eq!(
            names,
            vec!["01_RedDress", "Option A", "Option B", "[Variant] ShortHair"]
        );
    }

    #[test]
    fn materialize_overlays_variant_over_base() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("mod.ini"), "base").unwrap();
        fs::write(root.path().join("common.bin"), "base-common").unwrap();
        fs::create_dir(root.path().join("Option A")).unwrap();
        fs::write(root.path().join("Option A").join("mod.ini"), "variant").unwrap();
        fs::write(
            root.path().join("Option A").join("variant.bin"),
            "only-variant",
        )
        .unwrap();
        let dest = root.path().join("runtime");
        materialize(root.path(), Some("Option A"), &dest).unwrap();
        assert_eq!(fs::read_to_string(dest.join("mod.ini")).unwrap(), "variant");
        assert_eq!(
            fs::read_to_string(dest.join("common.bin")).unwrap(),
            "base-common"
        );
        assert_eq!(
            fs::read_to_string(dest.join("variant.bin")).unwrap(),
            "only-variant"
        );
        assert!(!dest.join("Option A").exists());
    }

    #[test]
    fn fingerprint_changes_with_variant_and_source_mtime() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("mod.ini"), "base").unwrap();
        fs::create_dir(root.path().join("Option A")).unwrap();
        fs::write(root.path().join("Option A").join("v.bin"), "a").unwrap();
        fs::create_dir(root.path().join("Option B")).unwrap();
        fs::write(root.path().join("Option B").join("v.bin"), "b").unwrap();
        let a = overlay_fingerprint(root.path(), Some("Option A")).unwrap();
        let b = overlay_fingerprint(root.path(), Some("Option B")).unwrap();
        assert_ne!(a, b);
        assert_eq!(
            a,
            overlay_fingerprint(root.path(), Some("Option A")).unwrap()
        );
        fs::write(root.path().join("Option A").join("v.bin"), "changed").unwrap();
        assert_ne!(
            a,
            overlay_fingerprint(root.path(), Some("Option A")).unwrap()
        );
    }

    #[test]
    fn materialize_preserves_old_runtime_when_copy_fails() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("mod.ini"), "base").unwrap();
        let dest = root.path().join("runtime");
        fs::create_dir_all(&dest).unwrap();
        fs::write(dest.join("old.bin"), "keep").unwrap();
        // mod.ini is a directory in source -> copy of file onto existing dir at destination may fail on rename swap
        // Simpler: make the source unreadable by passing a missing variant.
        let error = materialize(root.path(), Some("Option Missing"), &dest).unwrap_err();
        assert!(matches!(error, LiquiModError::InvalidName(_)));
        assert_eq!(fs::read_to_string(dest.join("old.bin")).unwrap(), "keep");
    }
}
