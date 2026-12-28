//! Mod 预览图缩略：确定性缓存路径 thumbs/{id}.jpg，源新则重生。

use std::collections::HashSet;
use std::path::{Path, PathBuf};

const IMAGE_EXTS: [&str; 7] = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"];
const THUMB_LONG_EDGE: u32 = 384;

// 缓存只能位于仓库自己的普通目录中。Windows Junction 和其他重解析点
// 也可能将读写重定向到仓库外，不能只检查 is_dir()。
fn is_redirected(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.is_symlink()
    }
}

fn cache_dir(library_root: &Path) -> Option<PathBuf> {
    let dir = library_root.join("thumbs");
    let metadata = std::fs::symlink_metadata(&dir).ok()?;
    (metadata.is_dir() && !is_redirected(&metadata)).then_some(dir)
}

fn remove_cache_file(path: &Path) {
    if std::fs::symlink_metadata(path).is_ok_and(|m| m.is_file() && !is_redirected(&m)) {
        let _ = std::fs::remove_file(path);
    }
}

fn collect_images(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_dir() && !ft.is_symlink() {
            collect_images(&path, depth + 1, out);
        } else if ft.is_file()
            && path
                .extension()
                .map(|e| {
                    let e = e.to_string_lossy().to_lowercase();
                    IMAGE_EXTS.contains(&e.as_str())
                })
                .unwrap_or(false)
        {
            out.push(path);
        }
    }
}

/// 在 mod 目录内找预览图：若指定了 custom_cover 且文件存在直接使用，
/// 否则 preview stem 优先，再次字典序第一张。
pub fn find_preview_image(mod_dir: &Path, custom_cover: Option<&str>) -> Option<PathBuf> {
    if let Some(rel) = custom_cover {
        if let Ok(custom_path) = crate::safe_path::ensure_contained(mod_dir, Path::new(rel)) {
            if matches!(
                std::fs::symlink_metadata(&custom_path),
                Ok(metadata) if metadata.is_file() && !is_redirected(&metadata)
            ) {
                return Some(custom_path);
            }
        }
    }

    let mut candidates: Vec<PathBuf> = Vec::new();
    collect_images(mod_dir, 0, &mut candidates);
    candidates.sort();
    candidates
        .iter()
        .find(|p| {
            p.file_stem()
                .map(|s| s.to_string_lossy().eq_ignore_ascii_case("preview"))
                .unwrap_or(false)
        })
        .cloned()
        .or_else(|| candidates.into_iter().next())
}

/// 生成/复用缩略图。无预览图或解码失败返回 Ok(None)。mtime 比较失败时保守重生。
pub fn ensure_thumbnail(
    library_root: &Path,
    mod_dir: &Path,
    mod_id: i64,
    custom_cover: Option<&str>,
) -> crate::error::Result<Option<PathBuf>> {
    let Some(src) = find_preview_image(mod_dir, custom_cover) else {
        return Ok(None);
    };
    if mod_id <= 0 {
        return Ok(None);
    }
    match std::fs::create_dir(library_root.join("thumbs")) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    let Some(thumb_dir) = cache_dir(library_root) else {
        return Ok(None);
    };
    let dest = thumb_dir.join(format!("{mod_id}.jpg"));
    match std::fs::symlink_metadata(&dest) {
        Ok(m) if !m.is_file() || is_redirected(&m) => return Ok(None),
        Ok(m) => {
            if let (Ok(s), Ok(d)) = (
                std::fs::metadata(&src).and_then(|m| m.modified()),
                m.modified(),
            ) {
                if d >= s {
                    return Ok(Some(dest));
                }
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.into()),
    }
    let img = match image::open(&src) {
        Ok(i) => i,
        Err(_) => return Ok(None), // 损坏图片不阻断列表
    };
    let thumb = img.thumbnail(THUMB_LONG_EDGE, THUMB_LONG_EDGE);
    let tmp = thumb_dir.join(format!("{mod_id}.jpg.{}.tmp", uuid::Uuid::new_v4()));
    let file = std::fs::File::create_new(&tmp)?;
    let write_result = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut writer = std::io::BufWriter::new(file);
        let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 80);
        thumb
            .to_rgb8()
            .write_with_encoder(encoder)
            .map_err(std::io::Error::other)?;
        writer.flush()
    })();
    if let Err(e) = write_result.and_then(|()| std::fs::rename(&tmp, &dest)) {
        remove_cache_file(&tmp);
        return Err(e.into());
    }
    Ok(Some(dest))
}

/// 删除缩略图缓存（mod 被移除时调用，防止 rowid 复用后串图）。不存在则静默。
pub fn remove_thumbnail(library_root: &Path, mod_id: i64) {
    if let Some(dir) = cache_dir(library_root).filter(|_| mod_id > 0) {
        remove_cache_file(&dir.join(format!("{mod_id}.jpg")));
    }
}

/// 回收孤儿缩略图：`thumbs/` 里揭示了已不存在的 mod id 的缓存一律删除。
/// 幂等、静默——无缓存目录或文件被占用时跳过，不影响主流程。
pub fn gc_thumbnails(library_root: &Path, valid_ids: &HashSet<i64>) {
    let Some(thumb_dir) = cache_dir(library_root) else {
        return;
    };
    let Ok(entries) = std::fs::read_dir(&thumb_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(stem) = name.to_str().and_then(|s| s.strip_suffix(".jpg")) else {
            continue;
        };
        // 只清理本模块生成的正整数编号，保留 02.jpg、+2.jpg 等其他文件。
        let Ok(id) = stem.parse::<i64>() else {
            continue;
        };
        if id > 0 && !valid_ids.contains(&id) && stem == id.to_string() {
            remove_cache_file(&entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remove_thumbnail_deletes_cache_and_tolerates_missing() {
        let lib_dir = tempfile::tempdir().unwrap();
        let mod_dir = tempfile::tempdir().unwrap();
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([9, 9, 9, 255]));
        img.save(mod_dir.path().join("preview.png")).unwrap();
        let t = ensure_thumbnail(lib_dir.path(), mod_dir.path(), 3, None)
            .unwrap()
            .unwrap();
        assert!(t.exists());
        remove_thumbnail(lib_dir.path(), 3);
        assert!(!t.exists());
        remove_thumbnail(lib_dir.path(), 3); // 幂等
    }

    #[test]
    fn gc_removes_orphan_thumbs_keeps_valid_and_temp() {
        let lib_dir = tempfile::tempdir().unwrap();
        let thumb_dir = lib_dir.path().join("thumbs");
        std::fs::create_dir_all(&thumb_dir).unwrap();
        // 已有缩略图：1.jpg（有效）、2.jpg（孤儿）、非缩略图文件不该动
        std::fs::write(thumb_dir.join("1.jpg"), b"a").unwrap();
        std::fs::write(thumb_dir.join("2.jpg"), b"b").unwrap();
        std::fs::write(thumb_dir.join("3.jpg.abc.tmp"), b"c").unwrap();
        std::fs::write(thumb_dir.join("note.txt"), b"d").unwrap();

        let valid = [1i64].into_iter().collect();
        gc_thumbnails(lib_dir.path(), &valid);

        assert!(thumb_dir.join("1.jpg").exists()); // 有效保留
        assert!(!thumb_dir.join("2.jpg").exists()); // 孤儿删除
        assert!(thumb_dir.join("3.jpg.abc.tmp").exists()); // tmp 跳过
        assert!(thumb_dir.join("note.txt").exists()); // 非缩略图不动
                                                      // 无 thumbs 目录时静默
        gc_thumbnails(&lib_dir.path().join("nope"), &valid);
    }

    #[test]
    fn gc_preserves_files_outside_the_cache_naming_scheme() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("thumbs");
        std::fs::create_dir(&dir).unwrap();
        let unrelated = [
            "2.txt",
            "2",
            "2.png",
            "02.jpg",
            "+2.jpg",
            "-2.jpg",
            "0.jpg",
            "2.jpg.tmp",
        ];
        for name in unrelated {
            std::fs::write(dir.join(name), b"keep").unwrap();
        }
        gc_thumbnails(root.path(), &HashSet::new());
        for name in unrelated {
            assert!(dir.join(name).is_file(), "removed {name}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn thumbnail_operations_do_not_follow_a_redirected_cache() {
        let lib = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let dir = lib.path().join("thumbs");
        junction::create(outside.path(), &dir).unwrap();
        std::fs::write(outside.path().join("1.jpg"), b"keep").unwrap();
        std::fs::write(outside.path().join("2.jpg"), b"keep").unwrap();
        remove_thumbnail(lib.path(), 1);
        gc_thumbnails(lib.path(), &HashSet::new());
        let preview = image::RgbImage::new(8, 8);
        preview.save(lib.path().join("preview.png")).unwrap();
        let result = ensure_thumbnail(lib.path(), lib.path(), 3, None);
        junction::delete(&dir).unwrap();
        assert!(outside.path().join("1.jpg").exists());
        assert!(outside.path().join("2.jpg").exists());
        assert!(!outside.path().join("3.jpg").exists());
        assert!(!matches!(result, Ok(Some(_))));
    }

    #[test]
    fn finds_preview_stem_first() {
        let dir = tempfile::tempdir().unwrap();
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([255, 0, 0, 255]));
        img.save(dir.path().join("aaa.png")).unwrap();
        img.save(dir.path().join("Preview.PNG")).unwrap();
        let found = find_preview_image(dir.path(), None).unwrap();
        assert_eq!(found.file_stem().unwrap().to_string_lossy(), "Preview");
    }

    #[test]
    fn rejects_custom_cover_outside_mod_dir() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([255, 0, 0, 255]));
        img.save(outside.path().join("secret.png")).unwrap();
        let relative = format!(
            "../{}/secret.png",
            outside.path().file_name().unwrap().to_string_lossy()
        );
        assert!(find_preview_image(dir.path(), Some(&relative)).is_none());
        assert!(find_preview_image(dir.path(), Some("file.png:ads")).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn custom_cover_cannot_escape_through_a_junction() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("outside.png"), b"outside").unwrap();
        let link = dir.path().join("linked");
        junction::create(outside.path(), &link).unwrap();
        let result = find_preview_image(dir.path(), Some("linked/outside.png"));
        junction::delete(&link).unwrap();
        assert!(result.is_none());
    }

    #[cfg(windows)]
    #[test]
    fn failed_cache_replacement_keeps_old_image_and_cleans_its_temp_file() {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::FILE_SHARE_READ;
        let lib = tempfile::tempdir().unwrap();
        let source = tempfile::tempdir().unwrap();
        let dir = lib.path().join("thumbs");
        std::fs::create_dir(&dir).unwrap();
        let dest = dir.join("1.jpg");
        std::fs::write(&dest, b"previous").unwrap();
        let file = std::fs::OpenOptions::new().write(true).open(&dest).unwrap();
        file.set_modified(std::time::UNIX_EPOCH).unwrap();
        drop(file);
        image::RgbImage::new(8, 8)
            .save(source.path().join("preview.png"))
            .unwrap();
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ.0)
            .open(&dest)
            .unwrap();
        assert!(ensure_thumbnail(lib.path(), source.path(), 1, None).is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert_eq!(std::fs::read(&dest).unwrap(), b"previous");
        drop(lock);
        assert_eq!(
            ensure_thumbnail(lib.path(), source.path(), 1, None).unwrap(),
            Some(dest)
        );
    }

    #[test]
    fn custom_cover_takes_precedence_over_preview() {
        let dir = tempfile::tempdir().unwrap();
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([255, 0, 0, 255]));
        img.save(dir.path().join("preview.png")).unwrap();
        img.save(dir.path().join("my_custom.png")).unwrap();
        let found = find_preview_image(dir.path(), Some("my_custom.png")).unwrap();
        assert_eq!(found.file_stem().unwrap().to_string_lossy(), "my_custom");
    }

    #[test]
    fn falls_back_to_first_image_and_searches_subdir() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("textures")).unwrap();
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([0, 255, 0, 255]));
        img.save(dir.path().join("textures/b.png")).unwrap();
        let found = find_preview_image(dir.path(), None).unwrap();
        assert!(found.ends_with("b.png"));
    }

    #[test]
    fn no_image_returns_none() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("mod.ini"), "x").unwrap();
        assert!(find_preview_image(dir.path(), None).is_none());
    }

    #[test]
    fn ensure_thumbnail_caches_and_regenerates_when_source_newer() {
        let lib_dir = tempfile::tempdir().unwrap();
        let mod_dir = tempfile::tempdir().unwrap();
        let img = image::RgbaImage::from_pixel(900, 300, image::Rgba([1, 2, 3, 255]));
        img.save(mod_dir.path().join("preview.png")).unwrap();
        let t1 = ensure_thumbnail(lib_dir.path(), mod_dir.path(), 7, None)
            .unwrap()
            .unwrap();
        assert!(t1.ends_with("7.jpg"));
        let thumb = image::open(&t1).unwrap();
        assert_eq!(thumb.width(), 384);
        let mtime1 = std::fs::metadata(&t1).unwrap().modified().unwrap();
        // 缓存新鲜：直接命中
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let t2 = ensure_thumbnail(lib_dir.path(), mod_dir.path(), 7, None)
            .unwrap()
            .unwrap();
        let mtime2 = std::fs::metadata(&t2).unwrap().modified().unwrap();
        assert_eq!(mtime1, mtime2);
        // 源更新：重生
        std::thread::sleep(std::time::Duration::from_millis(1100));
        img.save(mod_dir.path().join("preview.png")).unwrap();
        let t3 = ensure_thumbnail(lib_dir.path(), mod_dir.path(), 7, None)
            .unwrap()
            .unwrap();
        let mtime3 = std::fs::metadata(&t3).unwrap().modified().unwrap();
        assert!(mtime3 > mtime2);
    }
}
