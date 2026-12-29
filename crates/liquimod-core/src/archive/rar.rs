use std::path::{Component, Path, PathBuf};

use unrar::{
    error::{Code, UnrarError, When},
    Archive,
};

use super::ExtractBudget;
use crate::error::{LiquiModError, Result};

fn archive_err(
    path: &Path,
    source: impl std::error::Error + Send + Sync + 'static,
) -> LiquiModError {
    LiquiModError::Archive {
        path: path.to_path_buf(),
        source: Box::new(source),
    }
}

fn map_err(path: &Path, encrypted: Option<bool>, error: UnrarError) -> LiquiModError {
    match (error.code, error.when, encrypted) {
        (Code::MissingPassword, _, _) => LiquiModError::PasswordRequired(path.to_path_buf()),
        (Code::BadPassword, _, _) | (Code::BadData, When::Process, Some(true)) => {
            LiquiModError::WrongPassword(path.to_path_buf())
        }
        _ => archive_err(path, error),
    }
}

fn normalize_archive_path(archive_path: &Path) -> PathBuf {
    Archive::new(archive_path)
        .as_first_part()
        .filename()
        .to_path_buf()
}

/// 估算归档压缩字节量：`unrar` 0.5.8 不暴露单条目压缩后大小，因此以归档总大小
/// 作为条目压缩字节的上界（多卷 `.partN.rar` 累加后续分卷），供压缩比配额校验。
fn archive_compressed_bytes(archive_path: &Path, normalized: &Path) -> Result<u64> {
    let metadata = std::fs::metadata(normalized).map_err(|e| archive_err(archive_path, e))?;
    let mut total = metadata.len();
    let Some(name) = normalized.file_name().and_then(|value| value.to_str()) else {
        return Ok(total);
    };
    let lower = name.to_ascii_lowercase();
    let Some(marker) = lower.find(".part") else {
        return Ok(total);
    };
    if !lower.ends_with(".rar") {
        return Ok(total);
    }
    let digits = &lower[marker + ".part".len()..lower.len() - ".rar".len()];
    if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return Ok(total);
    }
    let Ok(parsed) = digits.parse::<u32>() else {
        return Ok(total);
    };
    let width = digits.len();
    let prefix = &name[..marker];
    let mut index = parsed.saturating_add(1);
    loop {
        let next_name = format!("{prefix}.part{index:0>width$}.rar");
        let next_path = normalized.with_file_name(next_name);
        match std::fs::metadata(&next_path) {
            Ok(meta) if meta.is_file() => {
                total = total.saturating_add(meta.len());
                index = index.saturating_add(1);
            }
            _ => break,
        }
    }
    Ok(total)
}

fn is_safe_entry(path: &Path) -> bool {
    !path.is_absolute()
        && path.components().all(|component| {
            !matches!(
                component,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
}

/// 解压 RAR 归档到 `dest`，支持加密归档（`password` 为 None 时遇加密归档返回
/// [`LiquiModError::PasswordRequired`]，错误密码返回 [`LiquiModError::WrongPassword`]）。
///
/// 失败语义：
/// - 解压非原子：中途失败时 `dest` 可能残留部分已解压文件，清理由调用方负责（Task 7 编排层处理）。
/// - `unrar` 0.5.8 将条目文件名暴露为 [`std::path::PathBuf`]，本实现不要求文件名可转换为 UTF-8。
/// - Rust 层会跳过含 `..` 组件、绝对路径或盘符前缀的条目，避免将不安全文件名传给解压函数。
/// - `unrar` 0.5.8 的 Unix 后端会将原始条目路径拼接到目标目录且不执行安全连接检查；Windows 原生后端会
///   通过 `ConvertPath` 清理路径组件。本实现仍保留 Rust 层防护以保持跨平台安全语义。
pub fn extract_rar(archive_path: &Path, dest: &Path, password: Option<&str>) -> Result<()> {
    let mut budget = ExtractBudget::new();
    extract_rar_with_budget(archive_path, dest, password, &mut budget)
}

pub(crate) fn extract_rar_with_budget(
    archive_path: &Path,
    dest: &Path,
    password: Option<&str>,
    budget: &mut ExtractBudget,
) -> Result<()> {
    let normalized_archive_path = normalize_archive_path(archive_path);
    let mut archive = match password {
        Some(pw) => Archive::with_password(&normalized_archive_path, pw).open_for_processing(),
        None => Archive::new(&normalized_archive_path).open_for_processing(),
    }
    .map_err(|error| map_err(archive_path, None, error))?;
    let compressed_bound = archive_compressed_bytes(archive_path, &normalized_archive_path)?;

    while let Some(header) = archive
        .read_header()
        .map_err(|error| map_err(archive_path, None, error))?
    {
        let encrypted = header.entry().is_encrypted();
        let entry = header.entry();
        let unpacked_size = entry.unpacked_size;
        budget.count_entry(archive_path)?;
        budget.check_metadata(archive_path, unpacked_size, Some(compressed_bound))?;
        let safe_entry = is_safe_entry(&entry.filename);
        let is_file = entry.is_file();
        let filename = entry.filename.clone();
        archive = if !safe_entry {
            header
                .skip()
                .map_err(|error| map_err(archive_path, Some(encrypted), error))?
        } else if is_file {
            let next = header
                .extract_with_base(dest)
                .map_err(|error| map_err(archive_path, Some(encrypted), error))?;
            let written = std::fs::symlink_metadata(dest.join(&filename))
                .ok()
                .filter(|metadata| metadata.file_type().is_file())
                .map(|metadata| metadata.len())
                .unwrap_or(unpacked_size);
            budget.check_metadata(archive_path, written, Some(compressed_bound))?;
            budget.commit_written(archive_path, written)?;
            next
        } else {
            header
                .skip()
                .map_err(|error| map_err(archive_path, Some(encrypted), error))?
        };
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        archive_compressed_bytes, extract_rar, is_safe_entry, map_err, normalize_archive_path,
    };
    use crate::error::LiquiModError;
    use std::path::{Path, PathBuf};
    use unrar::error::{Code, UnrarError, When};

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests")
            .join("fixtures")
            .join("unrar")
            .join(name)
    }

    #[test]
    fn garbage_rar_returns_archive_error() {
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("garbage.rar");
        std::fs::write(&archive, b"not a rar file").unwrap();
        let dest = tempfile::tempdir().unwrap();

        let result = extract_rar(&archive, dest.path(), None);

        assert!(matches!(result, Err(LiquiModError::Archive { .. })));
    }

    #[test]
    fn normalizes_non_first_volume_to_first_part() {
        assert_eq!(
            normalize_archive_path(Path::new("foo.part2.rar")),
            PathBuf::from("foo.part1.rar")
        );
        assert_eq!(
            normalize_archive_path(Path::new("foo.r02")),
            PathBuf::from("foo.r01")
        );
        assert_eq!(
            normalize_archive_path(Path::new("foo.rar")),
            PathBuf::from("foo.rar")
        );
    }

    #[test]
    fn opens_first_part_for_non_first_volume() {
        let dir = tempfile::tempdir().unwrap();
        let part2 = dir.path().join("foo.part2.rar");
        std::fs::write(&part2, b"not a rar file").unwrap();
        let dest = tempfile::tempdir().unwrap();

        let error = extract_rar(&part2, dest.path(), None).unwrap_err();

        match error {
            LiquiModError::Archive { source, .. } => {
                assert_eq!(source.to_string(), "Could not open archive");
            }
            other => panic!("unexpected error: {other:?}"),
        }
    }

    #[test]
    fn bad_data_process_maps_only_encrypted_entries_to_wrong_password() {
        let path = Path::new("archive.rar");

        assert!(matches!(
            map_err(
                path,
                Some(true),
                UnrarError::from(Code::BadData, When::Process)
            ),
            LiquiModError::WrongPassword(_)
        ));
        assert!(matches!(
            map_err(
                path,
                Some(false),
                UnrarError::from(Code::BadData, When::Process)
            ),
            LiquiModError::Archive { .. }
        ));
    }

    #[test]
    fn rejects_unsafe_entry_paths() {
        for path in [
            "../evil.txt",
            "dir/../../evil.txt",
            "/absolute/evil.txt",
            r"C:\absolute\evil.txt",
            r"\server\share\evil.txt",
        ] {
            assert!(!is_safe_entry(Path::new(path)), "{path}");
        }

        for path in ["textures/a.dds", "dir/./file.txt"] {
            assert!(is_safe_entry(Path::new(path)), "{path}");
        }
    }

    #[test]
    fn compressed_size_bound_sums_multipart_volumes() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("mod.part1.rar");
        std::fs::write(&first, vec![0u8; 100]).unwrap();
        std::fs::write(dir.path().join("mod.part2.rar"), vec![0u8; 200]).unwrap();
        std::fs::write(dir.path().join("mod.part3.rar"), vec![0u8; 300]).unwrap();
        std::fs::write(dir.path().join("mod.part5.rar"), vec![0u8; 999]).unwrap();
        std::fs::write(dir.path().join("unrelated.bin"), vec![0u8; 4096]).unwrap();

        assert_eq!(archive_compressed_bytes(&first, &first).unwrap(), 600);
    }

    #[test]
    fn rejects_high_ratio_entry_metadata() {
        let budget =
            crate::archive::ExtractBudget::with_limits(10, 200 * 1024 * 1024, 512 * 1024 * 1024);
        let error = budget
            .check_metadata(Path::new("bomb.rar"), 100 * 1024 * 1024, Some(64 * 1024))
            .unwrap_err();
        assert!(error.to_string().contains("compression ratio"));
    }

    #[test]
    fn extracts_real_rar() {
        let dest = tempfile::tempdir().unwrap();

        extract_rar(&fixture("version.rar"), dest.path(), None).unwrap();

        assert_eq!(
            std::fs::read_to_string(dest.path().join("VERSION")).unwrap(),
            "unrar-0.4.0"
        );
    }

    #[test]
    fn encrypted_rar_with_the_fixture_password_extracts() {
        let dest = tempfile::tempdir().unwrap();
        extract_rar(&fixture("crypted.rar"), dest.path(), Some("unrar")).unwrap();
        assert_eq!(
            std::fs::read_to_string(dest.path().join(".gitignore")).unwrap(),
            "target\nCargo.lock\n"
        );
    }

    #[test]
    fn wrong_password_maps() {
        let dest = tempfile::tempdir().unwrap();

        let error = extract_rar(&fixture("crypted.rar"), dest.path(), Some("wrong")).unwrap_err();

        assert!(matches!(error, LiquiModError::WrongPassword(_)));
    }

    #[test]
    fn missing_password_maps() {
        let dest = tempfile::tempdir().unwrap();

        let error = extract_rar(&fixture("crypted.rar"), dest.path(), None).unwrap_err();

        assert!(matches!(error, LiquiModError::PasswordRequired(_)));
    }
}
