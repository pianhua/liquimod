use super::{http, Offer, Result, Source};
use reqwest::Url;
use semver::Version;
use serde::{Deserialize, Serialize};

const INDEX: &str = "https://api.github.com/repos/pianhua/liquimod/releases?per_page=30";
const RELEASES: &str = "https://github.com/pianhua/liquimod/releases/download";
const FILES: [&str; 2] = ["LiquiMod-Windows-x64.zip", "LiquiMod-Windows-x64-setup.exe"];

#[derive(Deserialize)]
struct Entry {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
    published_at: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    state: String,
    size: u64,
    digest: Option<String>,
    browser_download_url: String,
}

#[derive(Serialize)]
pub struct Release {
    pub current: String,
    pub latest: String,
    pub available: bool,
    pub include_preview: bool,
    pub published: String,
    pub notes: String,
    pub files: Vec<Offer>,
}

pub async fn check_update(current: &str) -> Result<Release> {
    let url = Url::parse(INDEX).map_err(|_| "官方发布地址无效")?;
    let bytes = http::document(url, &Source::Release, 2 * 1024 * 1024).await?;
    select(current, &bytes)
}

fn select(current: &str, data: &[u8]) -> Result<Release> {
    let current = Version::parse(current.trim_start_matches('v')).map_err(|_| "当前版本号无效")?;
    let include_preview = !current.pre.is_empty();
    let entries: Vec<Entry> = serde_json::from_slice(data).map_err(|_| "无法解析官方版本信息")?;
    let (latest, entry) = entries
        .into_iter()
        .filter_map(|entry| {
            let version = Version::parse(entry.tag_name.strip_prefix('v')?).ok()?;
            if entry.draft
                || !version.build.is_empty()
                || (!include_preview && (entry.prerelease || !version.pre.is_empty()))
            {
                return None;
            }
            Some((version, entry))
        })
        .max_by(|(a, _), (b, _)| a.cmp_precedence(b))
        .ok_or(if include_preview {
            "官方发布页没有可用版本"
        } else {
            "近期未找到正式版"
        })?;
    let available = latest.cmp_precedence(&current).is_gt();
    let mut files = Vec::new();
    if !latest.cmp_precedence(&current).is_lt() {
        for name in FILES {
            let mut matching = entry.assets.iter().filter(|a| a.name == name);
            let Some(asset) = matching.next() else {
                continue;
            };
            let expected = format!("{RELEASES}/{}/{name}", entry.tag_name);
            if matching.next().is_some()
                || asset.state != "uploaded"
                || asset.browser_download_url != expected
            {
                continue;
            }
            let Some(digest) = asset
                .digest
                .as_deref()
                .and_then(|s| s.strip_prefix("sha256:"))
            else {
                continue;
            };
            let url = Url::parse(&expected).map_err(|_| "版本下载地址无效")?;
            if let Ok(file) = Offer::new(Source::Release, url, name, asset.size, digest) {
                files.push(file);
            }
        }
        if files.is_empty() {
            return Err("官方发布包缺少有效的文件信息或 SHA-256，无法安全下载".into());
        }
    }
    Ok(Release {
        current: current.to_string(),
        latest: latest.to_string(),
        include_preview,
        available,
        published: entry
            .published_at
            .unwrap_or_default()
            .chars()
            .take(10)
            .collect(),
        notes: entry.body.unwrap_or_default().chars().take(12000).collect(),
        files,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str) -> serde_json::Value {
        let name = FILES[0];
        json!({"tag_name":tag, "draft":false, "prerelease":tag.contains('-'), "assets":[
            {"name":name, "state":"uploaded", "size":98765, "digest":format!("sha256:{}","fe".repeat(32)),
             "browser_download_url":format!("{RELEASES}/{tag}/{name}")}
        ]})
    }

    #[test]
    fn skips_drafts_and_selects_by_semver_and_running_channel() {
        let mut draft = release("v3.0.0");
        draft["draft"] = true.into();
        let data = json!([
            release("v1.1.0-beta.10"),
            release("v1.1.0-beta.2"),
            draft,
            release("v1.0.1"),
            release("v1.0.9"),
            release("nightly")
        ])
        .to_string();
        let beta = select("1.1.0-beta.9", data.as_bytes()).unwrap();
        assert!(beta.available);
        assert_eq!(beta.latest, "1.1.0-beta.10");
        assert_eq!(beta.files[0].name, FILES[0]);
        let stable = select("1.0.9", data.as_bytes()).unwrap();
        assert!(!stable.available);
        assert_eq!(stable.latest, "1.0.9");
        assert_eq!(stable.files.len(), 1);
        assert!(select("1.1.0", data.as_bytes()).unwrap().files.is_empty());
    }

    #[test]
    fn rejects_unsigned_metadata_or_assets_from_another_repository() {
        for (key, value) in [
            (
                "browser_download_url",
                json!("https://github.com/other/tool/releases/download/x/evil.exe"),
            ),
            ("digest", json!(null)),
            ("digest", json!("sha256:ab")),
            ("size", json!(0)),
            ("size", json!(600_000_000)),
            ("state", json!("open")),
        ] {
            let mut entry = release("v1.2.0");
            entry["assets"][0][key] = value;
            assert!(
                select("1.0.0", json!([entry]).to_string().as_bytes()).is_err(),
                "{key}"
            );
        }
    }
}
