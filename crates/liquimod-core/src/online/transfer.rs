use super::{http, CancellationToken, Offer, Result};
use crate::safe_path::{ensure_contained, is_link, sanitize_relative_path};
use futures_util::TryStreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tempfile::NamedTempFile;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_util::io::StreamReader;

#[derive(Serialize)]
pub struct Download {
    pub path: PathBuf,
    pub cached: bool,
}

fn io_error(err: io::Error) -> String {
    format!("下载目录读写失败，请检查权限和剩余空间：{err}")
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| "文件检查中断")?
}

fn plain_dir(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path).map_err(io_error)?;
    if !meta.is_dir() || is_link(&meta) {
        return Err("下载目录必须是普通目录，请检查路径中是否包含链接".into());
    }
    Ok(())
}

fn destination(root: &Path, offer: &Offer, create: bool) -> Result<PathBuf> {
    if !root.is_absolute() {
        return Err("下载根目录必须使用绝对路径".into());
    }
    plain_dir(root)?;
    let path = offer.directory();
    let rel = sanitize_relative_path(&path).map_err(|e| e.to_string())?;
    let mut subdir = PathBuf::new();
    for part in rel.iter() {
        subdir.push(part);
        let dir = ensure_contained(root, &subdir).map_err(|e| e.to_string())?;
        if create {
            match fs::create_dir(&dir) {
                Err(e) if e.kind() != io::ErrorKind::AlreadyExists => return Err(io_error(e)),
                _ => {}
            }
        }
        plain_dir(&dir)?;
    }
    ensure_contained(root, &rel.join(&offer.name)).map_err(|e| e.to_string())
}

fn existing(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !is_link(&meta) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(io_error(e)),
        _ => Err("目标位置包含链接或未知内容，已停止下载".into()),
    }
}

fn header_matches(file: &str, bytes: &[u8]) -> bool {
    match file
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "zip" => bytes.starts_with(b"PK\x03\x04"),
        "rar" => {
            bytes.starts_with(b"Rar!\x1a\x07\x00") || bytes.starts_with(b"Rar!\x1a\x07\x01\x00")
        }
        "7z" => bytes.starts_with(b"7z\xbc\xaf\x27\x1c"),
        "exe" => bytes.starts_with(b"MZ"),
        _ => false,
    }
}

async fn copy_checked(
    offer: &Offer,
    mut input: impl AsyncRead + Unpin,
    mut output: impl AsyncWrite + Unpin,
    progress: &impl Fn(u64),
) -> Result<()> {
    let mut digest = Sha256::new();
    let mut header = Vec::with_capacity(8);
    let mut buffer = vec![0; 128 * 1024];
    let mut count = 0;
    let mut last = Instant::now();
    loop {
        let n = input
            .read(&mut buffer)
            .await
            .map_err(|_| "读取中断，请重试下载")?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > offer.bytes {
            return Err("文件超过声明大小，已停止下载".into());
        }
        if header.len() < 8 {
            header.extend_from_slice(&buffer[..n.min(8 - header.len())]);
            if header.len() == 8 && !header_matches(&offer.name, &header) {
                return Err("文件内容与声明的格式不符，已停止下载".into());
            }
        }
        digest.update(&buffer[..n]);
        output.write_all(&buffer[..n]).await.map_err(io_error)?;
        if last.elapsed() >= Duration::from_millis(120) {
            progress(count);
            last = Instant::now();
        }
    }
    if count != offer.bytes || !header_matches(&offer.name, &header) {
        return Err("文件不完整或格式不符，请重新下载".into());
    }
    if format!("{:x}", digest.finalize()) != offer.sha256 {
        return Err("SHA-256 校验失败，请核对来源并重新下载".into());
    }
    output.flush().await.map_err(io_error)?;
    progress(count);
    Ok(())
}

async fn checked_file(path: &Path, offer: &Offer, progress: &impl Fn(u64)) -> Result<()> {
    let file = tokio::fs::File::open(path).await.map_err(io_error)?;
    copy_checked(offer, file, tokio::io::sink(), progress).await
}

pub async fn verify_download(root: &Path, offer: &Offer) -> Result<PathBuf> {
    let base = root.to_path_buf();
    let item = offer.clone();
    let path = blocking(move || {
        let path = destination(&base, &item, false)?;
        if !existing(&path)? {
            return Err("下载文件已移除，请重新下载".into());
        }
        Ok(path)
    })
    .await?;
    checked_file(&path, offer, &|_| {}).await?;
    Ok(path)
}

// 保留来自互联网的区域信息。只有最终校验通过后，临时文件才会变成可执行的安装器或压缩包。
#[cfg(windows)]
fn mark_internet(temp: &NamedTempFile) -> Result<()> {
    use std::io::Write;
    let mut ads = temp.path().as_os_str().to_os_string();
    ads.push(":Zone.Identifier");
    let mut marker = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(ads)
        .map_err(io_error)?;
    marker
        .write_all(b"[ZoneTransfer]\r\nZoneId=3\r\n")
        .map_err(io_error)
}

fn create_partial(path: &Path, bytes: u64) -> Result<NamedTempFile> {
    let parent = path.parent().ok_or("下载目录无效")?;
    plain_dir(parent)?;
    if fs2::available_space(parent).map_err(io_error)? < bytes + 16 * 1024 * 1024 {
        return Err("下载目录所在磁盘空间不足".into());
    }
    let temp = tempfile::Builder::new()
        .prefix(".liquimod-")
        .suffix(".part")
        .tempfile_in(parent)
        .map_err(io_error)?;
    Ok(temp)
}

fn commit(root: &Path, offer: &Offer, temp: NamedTempFile) -> Result<Download> {
    let path = destination(root, offer, false)?;
    let handle = same_file::Handle::from_file(temp.as_file().try_clone().map_err(io_error)?)
        .map_err(io_error)?;
    if temp.path().parent() != path.parent()
        || !existing(temp.path())?
        || handle != same_file::Handle::from_path(temp.path()).map_err(io_error)?
    {
        return Err("下载临时文件已被替换，请重新下载".into());
    }
    #[cfg(windows)]
    mark_internet(&temp)?;
    temp.persist_noclobber(&path)
        .map_err(|e| match e.error.kind() {
            io::ErrorKind::AlreadyExists => "已存在同名文件，未覆盖".to_owned(),
            _ => io_error(e.error),
        })?;
    Ok(Download {
        path,
        cached: false,
    })
}

async fn stage(
    path: PathBuf,
    offer: &Offer,
    reader: impl AsyncRead + Unpin,
    progress: &impl Fn(u64),
) -> Result<NamedTempFile> {
    let size = offer.bytes;
    let temp = blocking(move || create_partial(&path, size)).await?;
    let mut file = tokio::fs::File::from_std(temp.as_file().try_clone().map_err(io_error)?);
    copy_checked(offer, reader, &mut file, progress).await?;
    file.sync_all().await.map_err(io_error)?;
    drop(file);
    Ok(temp)
}

pub async fn download(
    root: &Path,
    offer: &Offer,
    cancel: CancellationToken,
    progress: impl Fn(u64) + Sync,
) -> Result<Download> {
    let base = root.to_path_buf();
    let item = offer.clone();
    let pending = async {
        let (path, cached) = blocking(move || {
            let path = destination(&base, &item, true)?;
            let exists = existing(&path)?;
            Ok((path, exists))
        })
        .await?;
        if cached {
            checked_file(&path, offer, &progress)
                .await
                .map_err(|e| format!("已存在同名文件，未覆盖。{e}"))?;
            return Ok::<_, String>((path, None));
        }
        let response = http::get(offer.url.clone(), &offer.source).await?;
        if response
            .content_length()
            .is_some_and(|bytes| bytes != offer.bytes)
        {
            return Err("服务器报告的文件大小与目录不符，已停止下载".into());
        }
        let body = response
            .bytes_stream()
            .map_err(|_| io::Error::other("网络传输中断"));
        let temp = stage(path.clone(), offer, StreamReader::new(body), &progress).await?;
        Ok((path, Some(temp)))
    };
    let (path, staged) = tokio::select! {
        biased;
        _ = cancel.cancelled() => return Err("下载已取消".into()),
        outcome = pending => outcome?,
    };
    match staged {
        None => Ok(Download { path, cached: true }),
        Some(temp) => {
            let root = root.to_path_buf();
            let item = offer.clone();
            blocking(move || commit(&root, &item, temp)).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::online::Source;
    use reqwest::Url;

    const ZIP: &[u8] = b"PK\x03\x04abcdef";

    fn example() -> Offer {
        let hash = format!("{:x}", Sha256::digest(ZIP));
        Offer::new(
            Source::Catalog("wuwa".to_string()),
            Url::parse("https://example.org/a.zip").unwrap(),
            "秧秧.zip",
            ZIP.len() as u64,
            &hash,
        )
        .unwrap()
    }

    #[tokio::test]
    async fn only_verified_files_are_published_and_reused() {
        let temp = tempfile::tempdir().unwrap();
        let offer = example();
        let path = destination(temp.path(), &offer, true).unwrap();
        let part = stage(path.clone(), &offer, ZIP, &|_| {}).await.unwrap();
        assert!(!path.exists());
        commit(temp.path(), &offer, part).unwrap();
        assert_eq!(fs::read(&path).unwrap(), ZIP);
        #[cfg(windows)]
        assert!(
            fs::read_to_string(format!("{}:Zone.Identifier", path.display()))
                .unwrap()
                .contains("ZoneId=3")
        );
        assert_eq!(verify_download(temp.path(), &offer).await.unwrap(), path);
        assert!(
            download(temp.path(), &offer, CancellationToken::new(), |_| {})
                .await
                .unwrap()
                .cached
        );
        fs::write(&path, b"PK\x03\x04modded").unwrap();
        assert!(verify_download(temp.path(), &offer).await.is_err());
        assert!(
            download(temp.path(), &offer, CancellationToken::new(), |_| {})
                .await
                .is_err()
        );
        let part = stage(path.clone(), &offer, ZIP, &|_| {}).await.unwrap();
        assert!(commit(temp.path(), &offer, part).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"PK\x03\x04modded");
    }

    #[tokio::test]
    async fn rejects_bad_magic_digest_short_or_oversized_content_and_cleans_parts() {
        let temp = tempfile::tempdir().unwrap();
        let offer = example();
        let path = destination(temp.path(), &offer, true).unwrap();
        for bytes in [
            b"PK\x03\x04abc".as_slice(),
            b"PK\x03\x04abcdeg",
            b"PK\x03\x04abcdefg",
            b"MZabcd0123",
        ] {
            assert!(stage(path.clone(), &offer, bytes, &|_| {}).await.is_err());
            assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 0);
        }
        let cancel = CancellationToken::new();
        cancel.cancel();
        assert_eq!(
            download(temp.path(), &offer, cancel, |_| {})
                .await
                .err()
                .unwrap(),
            "下载已取消"
        );
        assert!(!path.exists());
    }

    #[tokio::test]
    async fn interruption_during_a_stalled_stream_removes_its_own_part() {
        let temp = tempfile::tempdir().unwrap();
        let offer = example();
        let path = destination(temp.path(), &offer, true).unwrap();
        let (mut writer, reader) = tokio::io::duplex(64);
        writer.write_all(&ZIP[..5]).await.unwrap();
        {
            let staged = stage(path.clone(), &offer, reader, &|_| {});
            tokio::pin!(staged);
            let dir = path.parent().unwrap();
            tokio::select! {
                _ = tokio::time::timeout(Duration::from_secs(4), async {
                    loop {
                        if fs::read_dir(dir).unwrap().count() == 1 { break; }
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                }) => assert_eq!(fs::read_dir(dir).unwrap().count(),1),
                _ = &mut staged => panic!("stalled reader completed"),
            }
        }
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 0);
    }

    #[cfg(windows)]
    #[test]
    fn refuses_existing_junction_at_any_download_level() {
        let temp = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        let link = temp.path().join("Downloads");
        junction::create(target.path(), &link).unwrap();
        let check = destination(temp.path(), &example(), true);
        junction::delete(&link).unwrap();
        assert!(check.is_err());
        assert_eq!(fs::read_dir(target.path()).unwrap().count(), 0);
    }
}
