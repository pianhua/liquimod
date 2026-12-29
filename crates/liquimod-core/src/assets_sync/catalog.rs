//! 安装记录按游戏隔离。旧的总清单包含从未下载的游戏，不能直接用作安装凭据。
use super::{AssetFileEntry, AssetManifest, AssetSyncService};
use crate::safe_path::{ensure_contained, is_link};
use std::{
    collections::HashSet,
    io::{self, Write},
    path::{Path, PathBuf},
};

pub(super) const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;
pub(super) const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 512 * 1024 * 1024;

impl AssetManifest {
    pub(super) fn for_game(mut self, game: Option<&str>) -> Result<Self, String> {
        if let Some(key) = game {
            if !crate::paths::is_valid_segment(key) {
                return Err("无效的图鉴目录".into());
            }
            let prefix = format!("{key}/").to_ascii_lowercase();
            self.files
                .retain(|f| f.path.to_ascii_lowercase().starts_with(&prefix));
            // 上游缺少该游戏时不能把本地文件全部判定为过期。
            let anchor = format!("{prefix}characters.json");
            if !self
                .files
                .iter()
                .any(|f| f.path.eq_ignore_ascii_case(&anchor))
            {
                return Err(format!("图鉴清单缺少 {key} 角色数据，已保留本地文件"));
            }
        }
        let mut names = HashSet::new();
        let mut total = 0;
        for f in &self.files {
            if !f.valid() || !names.insert(f.path.to_ascii_lowercase()) {
                return Err(format!("图鉴清单存在无效或重复文件：{}", f.path));
            }
            total += f.size;
            if total > MAX_TOTAL_BYTES || names.len() > 4096 {
                return Err("图鉴资源已超过下载上限".into());
            }
        }
        Ok(self)
    }
}

impl AssetFileEntry {
    fn valid(&self) -> bool {
        let path = Path::new(&self.path);
        self.size > 0
            && self.size <= MAX_FILE_BYTES
            && self.hash.len() == 16
            && self.hash.bytes().all(|b| b.is_ascii_hexdigit())
            && self.path.split('/').all(crate::paths::is_valid_segment)
            && matches!(
                path.extension()
                    .and_then(|s| s.to_str())
                    .map(str::to_ascii_lowercase)
                    .as_deref(),
                Some("json" | "png" | "webp" | "jpg" | "jpeg" | "svg" | "gif" | "txt")
            )
    }
}

impl AssetSyncService {
    fn scoped_manifest_path(&self, game: Option<&str>) -> io::Result<PathBuf> {
        match game {
            Some(name) if crate::paths::is_valid_segment(name) => {
                Ok(self.asset_root.join(format!("manifest.{name}.json")))
            }
            Some(_) => Err(io::Error::other("无效的图鉴目录")),
            None => Ok(self.manifest_path()),
        }
    }

    pub(super) async fn read_scoped_manifest(&self, game: Option<&str>) -> Option<AssetManifest> {
        let path = self.scoped_manifest_path(game).ok()?;
        let path = if game.is_some() && !tokio::fs::try_exists(&path).await.ok()? {
            self.manifest_path()
        } else {
            path
        };
        let meta = tokio::fs::symlink_metadata(&path).await.ok()?;
        if is_link(&meta) || !meta.is_file() || meta.len() > MAX_MANIFEST_BYTES {
            return None;
        }
        let bytes = tokio::fs::read(path).await.ok()?;
        let manifest = serde_json::from_slice::<AssetManifest>(&bytes)
            .ok()?
            .for_game(game)
            .ok()?;
        if let Some(name) = game {
            let anchor = format!("{name}/characters.json");
            let entry = manifest
                .files
                .iter()
                .find(|f| f.path.eq_ignore_ascii_case(&anchor))?;
            let target = ensure_contained(&self.asset_root, Path::new(&entry.path)).ok()?;
            if !Self::matches_file(&target, entry).await {
                return None;
            }
        }
        Some(manifest)
    }

    pub async fn local_version_for(&self, game: &str) -> Option<String> {
        self.read_scoped_manifest(Some(game))
            .await
            .map(|m| m.version)
    }

    pub(super) async fn matches_file(path: &Path, entry: &AssetFileEntry) -> bool {
        let Ok(meta) = tokio::fs::symlink_metadata(path).await else {
            return false;
        };
        meta.is_file()
            && !is_link(&meta)
            && meta.len() == entry.size
            && meta.len() <= MAX_FILE_BYTES
            && Self::compute_file_hash(path)
                .await
                .is_ok_and(|hash| hash.eq_ignore_ascii_case(&entry.hash))
    }

    pub(super) async fn write_scoped_manifest(
        &self,
        game: Option<&str>,
        manifest: &AssetManifest,
    ) -> io::Result<()> {
        let path = self.scoped_manifest_path(game)?;
        let json = serde_json::to_vec_pretty(manifest)?;
        tokio::task::spawn_blocking(move || {
            let parent = path
                .parent()
                .ok_or_else(|| io::Error::other("无效的清单路径"))?;
            std::fs::create_dir_all(parent)?;
            let mut temp = tempfile::NamedTempFile::new_in(parent)?;
            temp.write_all(&json)?;
            temp.as_file().sync_all()?;
            temp.persist(path).map_err(|e| e.error)?;
            Ok(())
        })
        .await
        .map_err(io::Error::other)?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(game: &str, data: &[u8]) -> AssetFileEntry {
        AssetFileEntry {
            path: format!("{game}/characters.json"),
            hash: format!("{:016x}", xxhash_rust::xxh3::xxh3_64(data)),
            size: data.len() as u64,
        }
    }

    #[tokio::test]
    async fn game_versions_require_real_files_and_keep_legacy_cache_separate() {
        let root = tempfile::tempdir().unwrap();
        let service = AssetSyncService::with_root(root.path().to_owned());
        let legacy = AssetManifest {
            version: "v1".into(),
            files: vec![entry("ZZZ", b"[]"), entry("WuWa", b"{}")],
        };
        service.write_local_manifest(&legacy).await.unwrap();
        std::fs::create_dir(root.path().join("ZZZ")).unwrap();
        std::fs::write(root.path().join("ZZZ/characters.json"), b"[]").unwrap();
        assert_eq!(
            service.local_version_for("ZZZ").await.as_deref(),
            Some("v1")
        );
        assert!(service.local_version_for("WuWa").await.is_none());
        std::fs::create_dir(root.path().join("WuWa")).unwrap();
        std::fs::write(root.path().join("WuWa/characters.json"), b"{}").unwrap();
        let mut next = legacy.clone().for_game(Some("WuWa")).unwrap();
        assert_eq!(next.files.len(), 1);
        next.version = "v2".into();
        service
            .write_scoped_manifest(Some("WuWa"), &next)
            .await
            .unwrap();
        assert_eq!(
            service.local_version_for("WuWa").await.as_deref(),
            Some("v2")
        );
        assert_eq!(
            service.local_version_for("ZZZ").await.as_deref(),
            Some("v1")
        );
        assert_eq!(service.read_local_manifest().await, Some(legacy));
        std::fs::write(root.path().join("WuWa/characters.json"), b"[]").unwrap();
        assert!(service.local_version_for("WuWa").await.is_none());
    }

    #[test]
    fn reject_partial_duplicate_or_oversized_remote_catalogs() {
        let entry = entry("ZZZ", b"[]");
        let mut m = AssetManifest {
            version: "v1".into(),
            files: vec![entry.clone()],
        };
        assert!(m.clone().for_game(Some("WuWa")).is_err());
        assert!(m.clone().for_game(Some("../ZZZ")).is_err());
        m.files.push(entry.clone());
        assert!(m.clone().for_game(Some("ZZZ")).is_err());
        m.files[1].path = "ZZZ/../WuWa/character.png".into();
        assert!(m.clone().for_game(Some("ZZZ")).is_err());
        m.files[1].path = "ZZZ/icon.webp".into();
        m.files[1].size = MAX_FILE_BYTES + 1;
        assert!(m.for_game(Some("ZZZ")).is_err());
    }
}
