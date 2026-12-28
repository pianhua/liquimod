use super::*;
use liquimod_core::archive::preview::{prepare_import, ImportPreview};
use liquimod_core::archive::PasswordBook;
use liquimod_core::filesystem::DeployStrategy;
use liquimod_core::safe_path::{ensure_contained, is_link};
use serde::Deserialize;
use std::collections::BTreeSet;
use std::sync::{atomic::AtomicBool, Arc, MutexGuard};

#[derive(Deserialize)]
pub struct ImportContext {
    game: String,
    library_root: String,
}

#[derive(Deserialize)]
pub struct InstallReview {
    pub context: ImportContext,
    pub stamp: String,
}

pub(super) struct ImportState {
    config: Arc<Mutex<Config>>,
    library: Arc<Mutex<Library>>,
    running: Arc<AtomicBool>,
}

impl From<&AppState> for ImportState {
    fn from(state: &AppState) -> Self {
        Self {
            config: state.config.clone(),
            library: state.library.clone(),
            running: state.game_running.clone(),
        }
    }
}

impl ImportState {
    // Config → Library。等待库锁期间可能已经切换游戏或开始运行。
    fn current(
        &self,
        context: Option<&ImportContext>,
    ) -> Result<(Config, MutexGuard<'_, Library>), String> {
        let cfg = lock_mutex(&self.config, "config")?.clone();
        let lib = lock_mutex(&self.library, "library")?;
        if lib.layout.root != cfg.library_root
            || context.is_some_and(|ctx| {
                ctx.game != cfg.active_game || Path::new(&ctx.library_root) != cfg.library_root
            })
        {
            return Err("游戏或仓库已切换，请重新选择导入文件".into());
        }
        if self.running.load(Ordering::Relaxed) {
            return Err("游戏运行中，退出后可继续导入".into());
        }
        if cfg.mods_dir.as_deref().is_some_and(|dir| {
            matches!(
                Deployer::new(&lib, dir).strategy(),
                DeployStrategy::CopyFallback
            )
        }) {
            return Err(
                "请将应用数据根和 3Dmigoto Mods 目录迁移到同一 NTFS/ReFS 卷后再安装".into(),
            );
        }
        Ok((cfg, lib))
    }

    pub(super) fn for_source(
        &self,
        context: Option<&ImportContext>,
        path: &Path,
    ) -> Result<(Config, MutexGuard<'_, Library>), String> {
        if !path.is_absolute() {
            return Err("找不到来源，请重新选择文件或目录".into());
        }
        let source = path.canonicalize().map_err(|_| "无法读取来源路径")?;
        let folder = source.is_dir();
        let (cfg, lib) = self.current(context)?;
        if paths_overlap(&source, &normalized_for_compare(&cfg.library_root))
            || cfg
                .mods_dir
                .as_ref()
                .is_some_and(|p| paths_overlap(&source, &normalized_for_compare(p)))
        {
            return Err("请从仓库和游戏部署目录之外选择来源".into());
        }
        if folder {
            // 已连接的外部目录及其子树不能借由选择父目录、更换角色或改名被托管复制。
            let normalized = |p: &Path| {
                PathBuf::from(
                    p.to_string_lossy()
                        .trim_start_matches(r"\\?\")
                        .to_lowercase(),
                )
            };
            let source = normalized(&source);
            let overlaps = |p: &Path| paths_overlap(&source, &normalized(p));
            if cfg.mod_sources.iter().any(|p| overlaps(p))
                || lib
                    .db
                    .external_paths()
                    .map_err(|e| e.to_string())?
                    .iter()
                    .any(|p| overlaps(Path::new(p)))
            {
                return Err("来源与已连接的外部 Mod 目录重叠，请选择其他文件夹".into());
            }
        }
        Ok((cfg, lib))
    }

    fn passwords(&self, context: &ImportContext, path: &Path) -> Result<Vec<String>, String> {
        let folder = path.is_dir();
        let (_, lib) = self.for_source(Some(context), path)?;
        if folder {
            return Ok(Vec::new());
        }
        PasswordBook::new(&lib.db)
            .candidates()
            .map_err(|e| e.to_string())
    }

    pub(super) fn install_reviewed(
        &self,
        review: &InstallReview,
        path: &Path,
        target: &str,
        password: Option<&str>,
        app: Option<&tauri::AppHandle>,
    ) -> Result<InstallResultDto, String> {
        let ctx = &review.context;
        let passwords = self.passwords(ctx, path)?;
        let Some((prepared, preview)) = prepare_import(path, password, passwords, None)
            .map_err(|e| humanize_install_error(&e))?
        else {
            return Ok(InstallResultDto::NeedsPassword);
        };
        if preview.stamp != review.stamp {
            return Err("来源已变更，请重新分析后再导入".into());
        }
        // 解压、扫描都不占用库锁。写入前再次校验当前上下文和运行态。
        let game = games::adapter(&ctx.game);
        if !game
            .characters()
            .iter()
            .any(|item| item.internal_name == target)
            && !game
                .weapons()
                .iter()
                .any(|item| item.internal_name == target)
            && !game
                .fixed_categories()
                .iter()
                .any(|(id, _, _)| *id == target)
        {
            return Err("安装目标已不可用，请重新选择目标".into());
        }
        let (cfg, lib) = self.for_source(Some(ctx), path)?;
        let outcome = prepared.commit(&lib.db, &lib, target.to_owned());
        let result = finish_install(&lib, game, outcome)?;
        if let InstallResultDto::Installed { mod_id, .. } = &result {
            if !self.running.load(Ordering::Relaxed) {
                maybe_auto_enable(&lib, &cfg, *mod_id, app);
            }
            tracing::info!("installed reviewed mod {mod_id}");
        }
        Ok(result)
    }
}

#[tauri::command]
pub async fn preview_install(
    state: tauri::State<'_, AppState>,
    context: ImportContext,
    path: String,
    password: Option<String>,
) -> Result<Option<ImportPreview>, String> {
    let imports = ImportState::from(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let passwords = imports.passwords(&context, path)?;
        let game = games::adapter(&context.game);
        let preview = prepare_import(path, password.as_deref(), passwords, Some(game))
            .map_err(|e| humanize_install_error(&e))?;
        Ok(preview.map(|(_, item)| item))
    })
    .await
    .map_err(|e| format!("分析导入来源失败：{e}"))?
}

// 每批读取一次。包括离线外部索引，以及尚未进入索引的磁盘同名项。
fn import_destinations(
    imports: &ImportState,
    context: &ImportContext,
) -> Result<BTreeSet<(String, String)>, String> {
    let (_, lib) = imports.current(Some(context))?;
    let mut occupied: BTreeSet<_> = lib
        .list()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|entry| (entry.character, entry.name))
        .collect();
    let library_root = lib.layout.root.clone();
    drop(lib);
    let failure = |e| format!("无法核对仓库重名项：{e}");
    let root = ensure_contained(&library_root, Path::new("mods")).map_err(|e| e.to_string())?;
    if is_link(&std::fs::symlink_metadata(&root).map_err(failure)?) {
        return Err("仓库的 mods 目录不能是链接，请检查仓库路径".into());
    }
    for dir in std::fs::read_dir(&root).map_err(failure)? {
        let dir = dir.map_err(failure)?;
        let meta = dir.metadata().map_err(failure)?;
        if !meta.is_dir() || is_link(&meta) {
            continue;
        }
        let target = dir.file_name().to_string_lossy().into_owned();
        let path = ensure_contained(&root, Path::new(&target)).map_err(|e| e.to_string())?;
        for entry in std::fs::read_dir(path).map_err(failure)? {
            let file = entry.map_err(failure)?;
            occupied.insert((
                target.clone(),
                file.file_name().to_string_lossy().into_owned(),
            ));
        }
    }
    Ok(occupied)
}

#[tauri::command]
pub async fn list_import_destinations(
    state: tauri::State<'_, AppState>,
    context: ImportContext,
) -> Result<BTreeSet<(String, String)>, String> {
    let imports = ImportState::from(state.inner());
    tauri::async_runtime::spawn_blocking(move || import_destinations(&imports, &context))
        .await
        .map_err(|e| format!("检查安装目录失败：{e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::tests::app_state_for_game_guard;
    use std::fs;

    fn setup() -> (tempfile::TempDir, ImportState, ImportContext) {
        let (root, state) = app_state_for_game_guard();
        let ctx = ImportContext {
            game: "hsr".into(),
            library_root: root.path().display().to_string(),
        };
        (root, ImportState::from(&state), ctx)
    }

    #[test]
    fn review_checks_disk_and_offline_external_index_without_mutating_either() {
        let (root, imports, ctx) = setup();
        let disk = root.path().join("mods/Kafka/Summer");
        fs::create_dir_all(&disk).unwrap();
        let source = tempfile::tempdir().unwrap();
        imports
            .library
            .lock()
            .unwrap()
            .add_external_folder(source.path(), "Firefly", "Winter")
            .unwrap();
        drop(source);
        let result = import_destinations(&imports, &ctx).unwrap();
        assert_eq!(result.len(), 2);
        assert!(result.contains(&("Kafka".into(), "Summer".into())));
        assert!(result.contains(&("Firefly".into(), "Winter".into())));
        assert!(disk.exists());
        assert_eq!(imports.library.lock().unwrap().list().unwrap().len(), 1);
    }

    #[test]
    fn managed_import_skips_connected_folders_and_their_parents_and_children() {
        let (root, imports, ctx) = setup();
        let download = tempfile::tempdir().unwrap();
        let folder = download.path().join("connected");
        let sub = folder.join("variant");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("mod.ini"), b"keep").unwrap();
        let inspect = |p: &Path| imports.passwords(&ctx, p);
        assert!(inspect(root.path()).unwrap_err().contains("仓库"));
        assert!(inspect(&folder).is_ok());
        let stamp = prepare_import(&folder, None, vec![], None)
            .unwrap()
            .unwrap()
            .1
            .stamp;
        let external = imports
            .library
            .lock()
            .unwrap()
            .add_external_folder(&folder, "Kafka", "test")
            .unwrap();
        for path in [download.path(), &folder, &sub] {
            assert!(inspect(path).unwrap_err().contains("外部 Mod"));
        }
        let review = InstallReview {
            context: ctx,
            stamp,
        };
        assert!(imports
            .install_reviewed(&review, &folder, "Firefly", None, None)
            .unwrap_err()
            .contains("外部 Mod"));
        assert_eq!(fs::read(sub.join("mod.ini")).unwrap(), b"keep");
        assert_eq!(
            imports.library.lock().unwrap().list().unwrap(),
            vec![external]
        );
    }

    #[test]
    fn review_rechecks_source_runtime_and_library_identity_before_commit() {
        let (_root, imports, ctx) = setup();
        let downloads = tempfile::tempdir().unwrap();
        let path = downloads.path().join("New");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("mod.ini"), b"Kafka").unwrap();
        let analyse = || {
            prepare_import(&path, None, vec![], Some(games::adapter("hsr")))
                .unwrap()
                .unwrap()
                .1
                .stamp
        };
        let mut review = InstallReview {
            context: ctx,
            stamp: analyse(),
        };
        let install =
            |review: &InstallReview| imports.install_reviewed(review, &path, "Firefly", None, None);
        imports.running.store(true, Ordering::Relaxed);
        assert!(install(&review).unwrap_err().contains("游戏运行中"));
        imports.running.store(false, Ordering::Relaxed);
        review.context.game = "genshin".into();
        assert!(install(&review).unwrap_err().contains("仓库已切换"));
        review.context.game = "hsr".into();
        let original = std::mem::take(&mut review.context.library_root);
        assert!(install(&review).unwrap_err().contains("仓库已切换"));
        review.context.library_root = original;
        fs::write(path.join("mod.ini"), b"Firefly").unwrap();
        assert!(install(&review).unwrap_err().contains("来源已变更"));
        assert!(imports.library.lock().unwrap().list().unwrap().is_empty());
        review.stamp = analyse();
        assert!(imports
            .install_reviewed(&review, &path, "not-in-catalog", None, None)
            .unwrap_err()
            .contains("目标已不可用"));
        assert!(matches!(
            install(&review),
            Ok(InstallResultDto::Installed { .. })
        ));
        assert!(install(&review).unwrap_err().contains("已存在同名"));
        let lib = imports.library.lock().unwrap();
        assert_eq!(lib.list().unwrap().len(), 1);
        assert!(lib.db.pending_ops().unwrap().is_empty());
    }
}
