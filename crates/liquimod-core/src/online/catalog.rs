use super::{http, safe_label, Offer, Result, Source};
use crate::games::GameRegistry;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Index {
    format: String,
    version: u32,
    game: String,
    title: String,
    items: Vec<Entry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    title: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    description: String,
    filename: String,
    url: String,
    bytes: u64,
    sha256: String,
}

#[derive(Serialize)]
pub struct Catalog {
    pub game: String,
    pub title: String,
    pub host: String,
    pub items: Vec<Item>,
}

#[derive(Serialize)]
pub struct Item {
    pub title: String,
    pub author: String,
    pub description: String,
    pub file: Offer,
}

pub async fn load_catalog(address: &str, game: &str) -> Result<Catalog> {
    let url = Url::parse(address.trim()).map_err(|_| "请输入 HTTPS 目录文件地址")?;
    let data = http::document(url.clone(), &Source::Catalog(game.to_owned()), 1024 * 1024).await?;
    parse(&url, &data, game)
}

fn label(value: &str, max: usize, required: bool) -> Result<String> {
    let s = value.trim();
    if !safe_label(value) || s.chars().count() > max || (s.is_empty() && required) {
        return Err("目录文字为空、过长或包含不可见控制字符".into());
    }
    Ok(s.to_string())
}

fn parse(base: &Url, data: &[u8], game: &str) -> Result<Catalog> {
    let index: Index = serde_json::from_slice(data)
        .map_err(|_| "目录格式不正确，请使用 LiquiMod 资源目录 JSON 文件")?;
    if index.format != "liquimod.catalog" || index.version != 1 {
        return Err("暂不支持此资源目录版本".into());
    }
    if index.game != game || GameRegistry::global().get(&index.game).is_none() {
        return Err("目录与当前游戏不匹配，请切换游戏或更换地址".into());
    }
    if index.items.len() > 500 {
        return Err("单个目录最多可包含 500 个资源".into());
    }
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    for (i, entry) in index.items.into_iter().enumerate() {
        let parse_item = || -> Result<Item> {
            if entry.url.is_empty() || entry.url.contains('\\') || !safe_label(&entry.url) {
                return Err("资源地址无效".into());
            }
            let url = base.join(&entry.url).map_err(|_| "资源地址无效")?;
            let file = Offer::new(
                Source::Catalog(game.to_owned()),
                url,
                &entry.filename,
                entry.bytes,
                &entry.sha256,
            )?;
            Ok(Item {
                title: label(&entry.title, 100, true)?,
                author: label(&entry.author, 60, false)?,
                description: label(&entry.description, 300, false)?,
                file,
            })
        };
        let item = parse_item().map_err(|e| format!("第 {} 项：{e}", i + 1))?;
        if !seen.insert(item.file.sha256.clone()) {
            return Err(format!("第 {} 项与之前的资源重复", i + 1));
        }
        items.push(item);
    }
    Ok(Catalog {
        title: label(&index.title, 80, true)?,
        host: http::hostname(base)?.to_string(),
        game: index.game,
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn sample() -> Value {
        json!({"format":"liquimod.catalog","version":1,"game":"zzz","title":"测试目录",
          "items":[{"title":"示例","filename":"安比-1.7z","url":"./mod/Anby.7z","bytes":80,"sha256":"12".repeat(32)}]})
    }

    fn read(value: Value) -> Result<Catalog> {
        parse(
            &Url::parse("https://example.org/test/catalog.json?access=private").unwrap(),
            value.to_string().as_bytes(),
            "zzz",
        )
    }

    #[test]
    fn relative_references_do_not_forward_query_strings() {
        let result = read(sample()).unwrap();
        assert_eq!(
            result.items[0].file.url.as_str(),
            "https://example.org/test/mod/Anby.7z"
        );
        let dto = serde_json::to_string(&result).unwrap();
        assert!(!dto.contains("https:") && !dto.contains("private"));
        assert_eq!(result.items[0].file.host, "example.org");
    }

    #[cfg(windows)]
    #[test]
    fn generated_catalog_round_trips_without_copying_files_or_overwriting_output() {
        use sha2::{Digest, Sha256};
        use std::{fs, os::windows::process::CommandExt, path::Path, process::Command};

        let source = tempfile::tempdir().unwrap();
        let root = source.path();
        let name = "安比 100% #1.zip";
        let data = b"local archive fixture";
        fs::write(root.join(name), data).unwrap();
        fs::write(root.join("private.ini"), b"private").unwrap();
        fs::create_dir(root.join("child")).unwrap();
        fs::write(root.join("child/secret.zip"), b"private").unwrap();
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/build_catalog.ps1");
        let generate = || {
            Command::new("powershell.exe")
                .creation_flags(0x08000000) // CREATE_NO_WINDOW
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                ])
                .arg(&script)
                .args(["-Game", "zzz", "-Title", "测试目录", "-InputDirectory"])
                .arg(root)
                .output()
                .unwrap()
        };
        let result = generate();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let output = root.join("catalog.json");
        let bytes = fs::read(&output).unwrap();
        let url = Url::parse("https://example.org/assets/catalog.json").unwrap();
        let catalog = parse(&url, &bytes, "zzz").unwrap();
        assert_eq!(catalog.title, "测试目录");
        assert_eq!(catalog.items.len(), 1);
        let file = &catalog.items[0].file;
        assert_eq!(file.name, name);
        assert_eq!(file.bytes, data.len() as u64);
        assert_eq!(file.sha256, format!("{:x}", Sha256::digest(data)));
        assert_eq!(
            file.url.path(),
            "/assets/%E5%AE%89%E6%AF%94%20100%25%20%231.zip"
        );
        assert_eq!(fs::read(root.join(name)).unwrap(), data);
        assert_eq!(fs::read_dir(root).unwrap().count(), 4);
        assert!(!generate().status.success());
        assert_eq!(fs::read(output).unwrap(), bytes);
    }

    #[test]
    fn rejects_mismatched_and_ambiguous_catalogs() {
        let mut wrong = sample();
        wrong["game"] = json!("hsr");
        assert!(read(wrong).is_err());
        let mut duplicate = sample();
        duplicate["items"] = json!([sample()["items"][0], sample()["items"][0]]);
        assert!(read(duplicate).is_err());
        for (key, value) in [
            ("filename", json!("../a.zip")),
            ("filename", json!("CON.zip")),
            ("filename", json!("image.png.exe")),
            ("title", json!("bad\u{202e}")),
            ("url", json!("file:///a.7z")),
            ("url", json!("http://evil.example")),
            ("url", json!("https://name:password@example.org")),
            ("sha256", json!("g".repeat(64))),
            ("bytes", json!(0)),
            ("bytes", json!(2_147_483_649u64)),
            ("extra", json!("<script>")),
        ] {
            let mut entry = sample();
            entry["items"][0][key] = value;
            assert!(read(entry).is_err(), "{key}");
        }
    }
}
