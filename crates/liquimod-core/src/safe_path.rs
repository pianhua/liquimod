use std::path::{Component, Path, PathBuf};
use thiserror::Error;

/// 传入 symlink_metadata 的结果。Windows 的 Junction 等重解析点也不能当作普通目录遍历。
pub fn is_link(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT
    }
    #[cfg(not(windows))]
    metadata.is_symlink()
}

#[derive(Debug, Error, PartialEq)]
pub enum SafePathError {
    #[error("路径包含父级目录跳转 (..): {0}")]
    ParentDirTraversal(String),
    #[error("路径包含绝对根目录或盘符前缀: {0}")]
    AbsoluteOrPrefixed(String),
    #[error("路径为空或包含非法组件: {0}")]
    InvalidComponent(String),
    #[error("目标路径逃逸出安全根目录 '{root}': '{target}'")]
    EscapesRoot { root: String, target: String },
}

/// 净化相对路径：仅允许 Component::Normal，严禁 ParentDir (..)、RootDir、Prefix (C:)、UNC
pub fn sanitize_relative_path(rel: &Path) -> Result<PathBuf, SafePathError> {
    let mut out = PathBuf::new();
    let mut has_component = false;

    for comp in rel.components() {
        match comp {
            Component::Normal(os_str) => {
                let Some(part) = os_str.to_str() else {
                    return Err(SafePathError::InvalidComponent(rel.display().to_string()));
                };
                if !crate::paths::is_valid_segment(part) {
                    return Err(SafePathError::InvalidComponent(rel.display().to_string()));
                }
                has_component = true;
                out.push(os_str);
            }
            Component::ParentDir => {
                return Err(SafePathError::ParentDirTraversal(rel.display().to_string()));
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err(SafePathError::AbsoluteOrPrefixed(rel.display().to_string()));
            }
            Component::CurDir => {
                // 忽略 '.'
            }
        }
    }

    if !has_component {
        return Err(SafePathError::InvalidComponent(rel.display().to_string()));
    }

    Ok(out)
}

/// 沿路径向上寻找最深的已存在祖先（不跟随符号链接判断是否存在）。
fn deepest_existing_ancestor(path: &Path) -> &Path {
    let mut cursor = path;
    loop {
        if std::fs::symlink_metadata(cursor).is_ok() {
            return cursor;
        }
        match cursor.parent() {
            Some(parent) if parent != cursor => cursor = parent,
            _ => return cursor,
        }
    }
}

/// 确保 relative_path 在 base_root 目录树之内，并返回拼接后的安全路径。
/// 即使目标尚不存在，也会规范化最近的已存在祖先并校验前缀，防止经由预置 Junction/符号链接逃逸。
pub fn ensure_contained(base_root: &Path, relative: &Path) -> Result<PathBuf, SafePathError> {
    let clean_rel = sanitize_relative_path(relative)?;
    let joined = base_root.join(&clean_rel);
    let escapes = || SafePathError::EscapesRoot {
        root: base_root.display().to_string(),
        target: joined.display().to_string(),
    };

    let canon_base = base_root.canonicalize().map_err(|_| escapes())?;
    let ancestor = deepest_existing_ancestor(&joined);
    let canon_ancestor = ancestor.canonicalize().map_err(|_| escapes())?;
    if !canon_ancestor.starts_with(&canon_base) {
        return Err(escapes());
    }

    Ok(joined)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_clean_normal_relative_path() {
        let p = Path::new("textures/diffuse.dds");
        let safe = sanitize_relative_path(p).unwrap();
        assert_eq!(safe, PathBuf::from("textures/diffuse.dds"));
    }

    #[test]
    fn rejects_parent_dir_traversal() {
        let p = Path::new("../outside.txt");
        assert!(matches!(
            sanitize_relative_path(p),
            Err(SafePathError::ParentDirTraversal(_))
        ));

        let p2 = Path::new("a/b/../../outside.txt");
        assert!(matches!(
            sanitize_relative_path(p2),
            Err(SafePathError::ParentDirTraversal(_))
        ));
    }

    #[test]
    fn rejects_absolute_and_drive_prefixed_paths() {
        let p = Path::new("/etc/passwd");
        assert!(matches!(
            sanitize_relative_path(p),
            Err(SafePathError::AbsoluteOrPrefixed(_))
        ));

        let p_win = Path::new("C:\\Windows\\System32");
        assert!(matches!(
            sanitize_relative_path(p_win),
            Err(SafePathError::AbsoluteOrPrefixed(_))
        ));
    }

    #[test]
    fn rejects_ads_and_reserved_names() {
        for path in ["file:ads", "sub/CON.txt", "a*b", "trailing."] {
            assert!(
                matches!(
                    sanitize_relative_path(Path::new(path)),
                    Err(SafePathError::InvalidComponent(_))
                ),
                "{path}"
            );
        }
    }

    #[test]
    fn accepts_missing_target_under_existing_root() {
        let dir = tempfile::tempdir().unwrap();
        let path = ensure_contained(dir.path(), Path::new("new/sub/file.txt")).unwrap();
        assert_eq!(path, dir.path().join("new").join("sub").join("file.txt"));
    }

    #[test]
    fn rejects_missing_or_unanchorable_root() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing-root");
        assert!(matches!(
            ensure_contained(&missing, Path::new("a.txt")),
            Err(SafePathError::EscapesRoot { .. })
        ));
    }

    #[cfg(windows)]
    #[test]
    fn rejects_escape_through_junction_for_missing_target() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let link = root.join("link");
        junction::create(&outside, &link).unwrap();
        let error = ensure_contained(&root, Path::new("link/evil/new.txt")).unwrap_err();
        assert!(matches!(error, SafePathError::EscapesRoot { .. }));
        let _ = junction::delete(&link);
    }
}
