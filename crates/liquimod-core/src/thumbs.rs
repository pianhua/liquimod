//! Mod 缩略图缓存。透明封面保留 PNG，普通图片使用 JPEG，源图更新时重建。

use crate::safe_path::is_link as is_redirected;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const IMAGE_EXTS: [&str; 7] = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "avif"];
const THUMB_LONG_EDGE: u32 = 384;
const JPEG_SUFFIX: &str = ".lm2.jpg";
const PNG_SUFFIX: &str = ".lm2.png";
const CACHE_SUFFIXES: [&str; 3] = [JPEG_SUFFIX, PNG_SUFFIX, ".jpg"];

/// 不放大小图。透明来源先预乘再缩小，避免透明区域的黑底混入边缘。
fn thumbnail(img: image::DynamicImage) -> (image::DynamicImage, bool) {
    let resize = img.width().max(img.height()) > THUMB_LONG_EDGE;
    if !img.color().has_alpha() {
        return (
            if resize {
                img.thumbnail(THUMB_LONG_EDGE, THUMB_LONG_EDGE)
            } else {
                img
            },
            false,
        );
    }
    let mut rgba = img.into_rgba8();
    let transparent = rgba.pixels().any(|p| p[3] < 255);
    if !resize {
        return (rgba.into(), transparent);
    }
    if transparent {
        for pixel in rgba.pixels_mut() {
            let alpha = u16::from(pixel[3]);
            for channel in &mut pixel.0[..3] {
                *channel = ((u16::from(*channel) * alpha + 127) / 255) as u8;
            }
        }
    }
    let mut thumb = image::DynamicImage::from(rgba)
        .thumbnail(THUMB_LONG_EDGE, THUMB_LONG_EDGE)
        .into_rgba8();
    if transparent {
        for pixel in thumb.pixels_mut() {
            let alpha = u16::from(pixel[3]);
            if alpha != 0 && alpha != 255 {
                for channel in &mut pixel.0[..3] {
                    *channel = ((u16::from(*channel) * 255 + alpha / 2) / alpha).min(255) as u8;
                }
            }
        }
    }
    (thumb.into(), transparent)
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
    // 旧版 jpg 已丢失透明度。只在看到原图并成功写入新缓存后再回收旧文件。
    let jpeg = thumb_dir.join(format!("{mod_id}{JPEG_SUFFIX}"));
    let png = thumb_dir.join(format!("{mod_id}{PNG_SUFFIX}"));
    let source_time = std::fs::metadata(&src).and_then(|m| m.modified()).ok();
    let mut fresh = None;
    for path in [&jpeg, &png] {
        match std::fs::symlink_metadata(path) {
            Ok(m) if !m.is_file() || is_redirected(&m) => return Ok(None),
            Ok(m) => {
                if let (Some(s), Ok(d)) = (source_time, m.modified()) {
                    if d >= s && m.len() > 0 && m.len() <= 1024 * 1024 {
                        fresh = fresh.max(Some((d, path)));
                    }
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    if let Some((_, path)) = fresh {
        return Ok(Some(path.to_owned()));
    }
    let img = match image::open(&src) {
        Ok(i) => i,
        Err(_) => return Ok(None), // 损坏图片不阻断列表
    };
    let (thumb, transparent) = thumbnail(img);
    let (dest, other) = if transparent {
        (png, jpeg)
    } else {
        (jpeg, png)
    };
    let tmp = thumb_dir.join(format!("{mod_id}.{}.tmp", uuid::Uuid::new_v4()));
    let file = std::fs::File::create_new(&tmp)?;
    let write_result = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut writer = std::io::BufWriter::new(file);
        if transparent {
            thumb
                .write_with_encoder(image::codecs::png::PngEncoder::new(&mut writer))
                .map_err(std::io::Error::other)?;
        } else {
            let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 80);
            thumb
                .into_rgb8()
                .write_with_encoder(encoder)
                .map_err(std::io::Error::other)?;
        }
        writer.flush()
    })();
    if let Err(e) = write_result.and_then(|()| std::fs::rename(&tmp, &dest)) {
        remove_cache_file(&tmp);
        return Err(e.into());
    }
    remove_cache_file(&other);
    remove_cache_file(&thumb_dir.join(format!("{mod_id}.jpg")));
    Ok(Some(dest))
}

/// 删除缩略图缓存（mod 被移除时调用，防止 rowid 复用后串图）。不存在则静默。
pub fn remove_thumbnail(library_root: &Path, mod_id: i64) {
    if let Some(dir) = cache_dir(library_root).filter(|_| mod_id > 0) {
        for suffix in CACHE_SUFFIXES {
            remove_cache_file(&dir.join(format!("{mod_id}{suffix}")));
        }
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
        let Some(stem) = name.to_str().and_then(|s| {
            CACHE_SUFFIXES
                .iter()
                .find_map(|suffix| s.strip_suffix(suffix))
        }) else {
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
    fn transparent_preview_replaces_legacy_cache_and_switches_back_to_jpeg() {
        let lib = tempfile::tempdir().unwrap();
        let source = tempfile::tempdir().unwrap();
        let dir = lib.path().join("thumbs");
        std::fs::create_dir(&dir).unwrap();
        let original = source.path().join("preview.png");
        let mut image = image::RgbaImage::from_pixel(8, 8, image::Rgba([29, 96, 140, 255]));
        image.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));
        image.put_pixel(1, 0, image::Rgba([29, 96, 140, 100]));
        image.save(&original).unwrap();
        let legacy = dir.join("2.jpg");
        std::fs::write(&legacy, b"legacy opaque cache").unwrap();
        let unrelated = dir.join("2.png");
        std::fs::write(&unrelated, b"unrelated").unwrap();
        let get = || {
            ensure_thumbnail(lib.path(), source.path(), 2, None)
                .unwrap()
                .unwrap()
        };
        let path = get();
        assert!(path.ends_with("2.lm2.png"));
        assert!(!legacy.exists());
        let thumb = image::open(&path).unwrap().to_rgba8();
        assert_eq!(thumb.dimensions(), (8, 8));
        assert_eq!(thumb.get_pixel(0, 0)[3], 0);
        assert_eq!(thumb.get_pixel(1, 0)[3], 100);
        assert_eq!(path, get());
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH)
            .unwrap();
        image::RgbaImage::from_pixel(8, 8, image::Rgba([10, 200, 233, 255]))
            .save(&original)
            .unwrap();
        let opaque = get();
        assert!(opaque.ends_with("2.lm2.jpg"));
        assert!(!path.exists());
        assert!(!image::open(&opaque).unwrap().color().has_alpha());
        gc_thumbnails(lib.path(), &HashSet::new());
        assert!(!opaque.exists());
        assert_eq!(std::fs::read(unrelated).unwrap(), b"unrelated");
    }

    #[test]
    fn downsampling_does_not_mix_black_transparent_pixels_into_the_edge() {
        let image = image::RgbaImage::from_fn(THUMB_LONG_EDGE * 2, 2, |x, _| {
            if x % 2 == 0 {
                image::Rgba([0, 0, 0, 0])
            } else {
                image::Rgba([255, 200, 10, 255])
            }
        });
        let (small, transparent) = thumbnail(image.into());
        assert!(transparent);
        let rgba = small.to_rgba8();
        assert_eq!(rgba.dimensions(), (THUMB_LONG_EDGE, 1));
        let edge = rgba.get_pixel(0, 0);
        assert!((127..=128).contains(&edge[3]));
        assert!(edge[0] >= 254 && edge[1] >= 198);
    }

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
        let dest = dir.join("1.lm2.jpg");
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
        assert!(t1.ends_with("7.lm2.jpg"));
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
