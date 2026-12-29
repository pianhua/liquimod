//! 只有用户点击检查或读取目录时才请求网络。下载凭据只在后端构造。
mod catalog;
mod http;
mod release;
mod transfer;

pub use catalog::{load_catalog, Catalog};
pub use release::{check_update, Release};
pub use tokio_util::sync::CancellationToken;
pub use transfer::{download, verify_download, Download};

use reqwest::Url;
use serde::Serialize;
use std::path::PathBuf;
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Source {
    Release,
    Catalog(String),
}

/// IPC 只接受 id。下载地址、游戏、摘要和文件名始终来自校验过的同一条记录。
#[derive(Clone, Serialize)]
pub struct Offer {
    pub id: String,
    pub name: String,
    pub host: String,
    pub bytes: u64,
    pub sha256: String,
    #[serde(skip)]
    url: Url,
    #[serde(skip)]
    source: Source,
}

impl Offer {
    fn new(source: Source, url: Url, name: &str, bytes: u64, digest: &str) -> Result<Self> {
        let max = match source {
            Source::Release => 512 * 1024 * 1024,
            Source::Catalog(_) => 2 * 1024 * 1024 * 1024u64,
        };
        if bytes == 0 || bytes > max {
            return Err("文件大小超出下载限制或未声明大小".into());
        }
        if !crate::paths::is_valid_segment(name)
            || name.encode_utf16().count() > 100
            || !safe_label(name)
            || name.trim() != name
            || name.starts_with('.')
        {
            return Err("文件名无效，请使用不含路径的短文件名".into());
        }
        let extension = name
            .rsplit('.')
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !(matches!(extension.as_str(), "zip" | "rar" | "7z")
            || source == Source::Release && extension == "exe")
        {
            return Err("资源仅支持 ZIP、7z 和 RAR 压缩包".into());
        }
        if digest.len() != 64 || !digest.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("缺少有效的 SHA-256 校验值".into());
        }
        Ok(Self {
            id: Uuid::new_v4().to_string(),
            host: http::hostname(&url)?.to_owned(),
            name: name.to_owned(),
            bytes,
            sha256: digest.to_ascii_lowercase(),
            url,
            source,
        })
    }

    fn directory(&self) -> PathBuf {
        let section = match &self.source {
            Source::Release => "Updates",
            Source::Catalog(game) => game,
        };
        PathBuf::from("Downloads")
            .join(section)
            .join(&self.sha256[..16])
    }
}

fn safe_label(text: &str) -> bool {
    !text.chars().any(|c| {
        c.is_control() || matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
    })
}
