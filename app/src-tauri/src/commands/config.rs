use super::*;
use crate::config::GameProfile;

#[tauri::command]
pub fn get_config(state: tauri::State<AppState>) -> Result<ConfigDto, String> {
    let config = lock_mutex(&state.config, "config")?;
    Ok(config_dto(&config))
}

#[tauri::command]
pub fn list_games() -> Vec<GameInfoDto> {
    game_info_dtos()
}

fn restart_after_failed_switch(app: &tauri::AppHandle, state: &AppState) {
    crate::start_watcher(app, state);
    crate::start_game_watchdog(app, state);
}

async fn switch_game_inner(
    app: &tauri::AppHandle,
    state: &AppState,
    target: &str,
) -> Result<ConfigDto, String> {
    let base_root = Config::config_root(&state.config_path);
    let (current, target_profile) = {
        let config = lock_mutex(&state.config, "config")?;
        if config.active_game == target {
            return Ok(config_dto(&config));
        }
        let profile = config
            .game_profiles
            .get(target)
            .cloned()
            .unwrap_or_else(|| GameProfile::for_game(&base_root, target));
        (config.clone(), profile)
    };
    ensure_game_stopped(state, "切换游戏")?;

    // 即使看门狗尚未刷新，也直接检查所有已支持游戏与配置的外部 exe 是否在运行。
    let mut process_names = all_known_game_process_names();
    for id in [current.active_game.as_str(), target] {
        if !games::supports_runtime(id) {
            process_names.extend(
                games::adapter(id)
                    .process_names()
                    .iter()
                    .map(|s| s.to_string()),
            );
        }
    }
    for exe in [current.game_exe.as_ref(), target_profile.game_exe.as_ref()]
        .into_iter()
        .flatten()
    {
        if let Some(name) = exe.file_name().and_then(|n| n.to_str()) {
            if !process_names
                .iter()
                .any(|existing| existing.eq_ignore_ascii_case(name))
            {
                process_names.push(name.to_string());
            }
        }
    }
    let running = tauri::async_runtime::spawn_blocking(move || {
        let refs: Vec<&str> = process_names.iter().map(String::as_str).collect();
        liquimod_core::refresh::is_game_running(&refs)
    })
    .await
    .map_err(|e| format!("检查游戏进程任务失败：{e}"))?;
    if running {
        return Err("检测到游戏正在运行，请先退出当前游戏和目标游戏后再切换".to_string());
    }

    let mut prepare_config = current.clone();
    prepare_config.switch_active_game(target, &base_root)?;
    let expected_library_root = prepare_config.library_root.clone();
    let expected_mods_dir = prepare_config.mods_dir.clone();
    let expected_active_game = prepare_config.active_game.clone();

    // 停止旧游戏的目录监控、看门狗与刷新 helper；准备失败时恢复。
    let old_watcher = lock_mutex(&state.watcher, "watcher")?.take();
    drop(old_watcher);
    let old_watchdog = lock_mutex(&state.game_watchdog, "game_watchdog")?.take();
    drop(old_watchdog);
    let old_refresh = lock_mutex(&state.refresh, "refresh")?.take();
    drop(old_refresh);

    let target_base = base_root.clone();
    let prepared = tauri::async_runtime::spawn_blocking(move || {
        prepare_config.check_library_location(&target_base, &prepare_config.library_root)?;
        let game = games::adapter(&prepare_config.active_game);
        let data_root = prepare_config.data_root();
        if let Err(error) = std::fs::create_dir_all(&data_root) {
            return Err(format!("创建游戏数据目录失败：{error}"));
        }
        if prepare_config.has_runtime() {
            if let Err(error) = liquimod_core::migoto_sync::seed_bundled_packages_for(
                &data_root,
                game.core_package_name(),
            ) {
                tracing::warn!(
                    "seed bundled packages for {} failed: {error}",
                    prepare_config.active_game
                );
            }
            liquimod_core::migoto_sync::init_migoto_workspace_for(
                &prepare_config.managed_migoto_dir(),
                game.core_package_name(),
            )
            .map_err(|e| format!("初始化目标游戏 3DMigoto 工作区失败：{e}"))?;
        }
        let categories = game.fixed_categories();
        let library = Library::open_for(&prepare_config.library_root, categories)
            .or_else(|_| Library::init_for(&prepare_config.library_root, categories))
            .map_err(|e| format!("打开目标游戏 Mod 库失败：{e}"))?;
        if let Err(error) = crate::reconcile_and_diff_for_game(
            &library,
            game,
            prepare_config.mods_dir.as_deref(),
            &prepare_config.mod_sources,
            true,
        ) {
            tracing::warn!("switch game initial scan failed: {error}");
        }
        Ok::<Library, String>(library)
    })
    .await;

    let new_library = match prepared {
        Ok(Ok(library)) => library,
        Ok(Err(error)) => {
            restart_after_failed_switch(app, state);
            return Err(error);
        }
        Err(error) => {
            restart_after_failed_switch(app, state);
            return Err(format!("切换游戏任务失败：{error}"));
        }
    };

    let commit = (|| -> Result<Config, String> {
        let mut guard = lock_mutex(&state.config, "config")?;
        let mut merged = guard.clone();
        merged.switch_active_game(target, &base_root)?;
        if merged.active_game != expected_active_game
            || merged.library_root != expected_library_root
            || merged.mods_dir != expected_mods_dir
        {
            return Err("配置在切换游戏期间发生变化，请重试".to_string());
        }
        merged
            .save_to(&state.config_path)
            .map_err(|error| format!("保存游戏切换配置失败：{error}"))?;
        *guard = merged.clone();
        Ok(merged)
    })();
    let next_config = match commit {
        Ok(config) => config,
        Err(error) => {
            restart_after_failed_switch(app, state);
            return Err(error);
        }
    };
    {
        let mut library = lock_mutex(&state.library, "library")?;
        *library = new_library;
    }
    if next_config.has_runtime() {
        let asset_root = next_config.data_root().join("GameAssets");
        if let Err(error) = std::fs::create_dir_all(&asset_root) {
            tracing::warn!("creating GameAssets directory after game switch failed: {error}");
        }
        liquimod_core::games::set_asset_root_for(&next_config.active_game, asset_root);
        games::adapter(&next_config.active_game).reload();
    }
    state.game_running.store(false, Ordering::Relaxed);
    if let Ok(mut cleanup) = lock_mutex(&state.deferred_runtime_cleanup, "deferred_runtime_cleanup")
    {
        cleanup.clear();
    }

    crate::start_watcher(app, state);
    crate::start_game_watchdog(app, state);
    let dto = config_dto(&next_config);
    let _ = app.emit(
        "game-switched",
        serde_json::json!({
            "game": next_config.active_game,
            "display_name": games::adapter(&next_config.active_game).display_name(),
            "config": dto,
        }),
    );
    Ok(dto)
}

#[tauri::command]
pub async fn switch_game(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    game: String,
) -> Result<ConfigDto, String> {
    let target = game.trim().to_string();
    if !Config::is_supported_game(&target) {
        return Err(format!("不支持的游戏：{target}"));
    }
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "切换游戏")?;
    switch_game_inner(&app, state.inner(), &target).await
}

#[tauri::command]
pub fn choose_mods_dir(
    app: tauri::AppHandle,
    state: tauri::State<AppState>,
    path: String,
) -> Result<ConfigDto, String> {
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "更改 Mods 目录")?;
    let dto = {
        let mut config = runtime_config(&state)?;
        let dto = set_mods_dir(&mut config, PathBuf::from(path))?;
        config
            .save_to(&state.config_path)
            .map_err(|e| format!("配置保存失败：{e}"))?;
        dto
    };
    crate::start_watcher(&app, state.inner());
    Ok(dto)
}

#[tauri::command]
pub async fn add_mod_source(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "添加外部 Mod 源")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "添加外部 Mod 源")?;
    let config = std::sync::Arc::clone(&state.config);
    let library = std::sync::Arc::clone(&state.library);
    let config_path = state.config_path.clone();
    let game_running = state.game_running.load(Ordering::Relaxed);
    let source_path = PathBuf::from(path);
    let result: ConfigDto = tauri::async_runtime::spawn_blocking(move || {
        let snapshot = lock_mutex(&config, "config")?.clone();
        let source = validate_mod_source(&snapshot, &source_path)?;
        let game_id = snapshot.active_game.clone();
        let game = games::adapter(&game_id);
        let config_changed = !snapshot
            .mod_sources
            .iter()
            .map(|value| normalized_for_compare(value))
            .any(|value| value == source);
        let mut candidate_sources = snapshot.mod_sources.clone();
        if config_changed {
            candidate_sources.push(source.clone());
            candidate_sources.sort_by_key(|value| value.to_string_lossy().to_lowercase());
        }
        let mods_dir = snapshot.mods_dir.clone();
        {
            let lib = lock_mutex(&library, "library")?;
            crate::reconcile_and_diff_for_game(
                &lib,
                game,
                mods_dir.as_deref(),
                &candidate_sources,
                !game_running,
            )
            .map_err(|e| format!("扫描外部 Mod 源失败：{e}"))?;
        }
        let mut guard = lock_mutex(&config, "config")?;
        let mut latest = guard.clone();
        if latest.active_game != game_id {
            return Err("配置在添加外部 Mod 源期间发生变化，请重试".to_string());
        }
        if config_changed
            && !latest
                .mod_sources
                .iter()
                .map(|value| normalized_for_compare(value))
                .any(|value| value == source)
        {
            latest.mod_sources.push(source);
            latest
                .mod_sources
                .sort_by_key(|value| value.to_string_lossy().to_lowercase());
        }
        if config_changed {
            latest
                .save_to(&config_path)
                .map_err(|e| format!("保存外部 Mod 源配置失败：{e}"))?;
            *guard = latest.clone();
        }
        Ok::<ConfigDto, String>(config_dto(&latest))
    })
    .await
    .map_err(|e| format!("添加外部 Mod 源任务失败：{e}"))??;
    crate::start_watcher(&app, state.inner());
    Ok(result)
}

#[tauri::command]
pub async fn remove_mod_source(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "移除外部 Mod 源")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "移除外部 Mod 源")?;
    let config = std::sync::Arc::clone(&state.config);
    let library = std::sync::Arc::clone(&state.library);
    let config_path = state.config_path.clone();
    let requested = normalized_for_compare(Path::new(&path));
    let result: ConfigDto = tauri::async_runtime::spawn_blocking(move || {
        let snapshot = lock_mutex(&config, "config")?.clone();
        let game_id = snapshot.active_game.clone();
        let mods_dir = snapshot.mods_dir.clone();
        if !snapshot
            .mod_sources
            .iter()
            .any(|value| normalized_for_compare(value) == requested)
        {
            return Err("未找到要移除的外部 Mod 源".to_string());
        }

        // 解除连接只删除索引与 LiquiMod 自己创建的 Junction，不触碰源目录中的任何文件。
        let lib = lock_mutex(&library, "library")?;
        let external_entries = lib
            .db
            .list_mods()
            .map_err(|e| format!("读取外部 Mod 索引失败：{e}"))?
            .into_iter()
            .filter(|entry| {
                entry.storage_kind == ModStorageKind::External
                    && entry
                        .source_path
                        .as_deref()
                        .map(|source| {
                            let source = normalized_for_compare(Path::new(source));
                            source == requested || source.starts_with(&requested)
                        })
                        .unwrap_or(false)
            })
            .collect::<Vec<_>>();
        if let Some(mods_dir) = mods_dir.as_deref() {
            let deployer = Deployer::new(&lib, mods_dir);
            for entry in &external_entries {
                if entry.enabled {
                    deployer
                        .disable(entry.id)
                        .map_err(|e| format!("移除外部 Mod 部署失败：{e}"))?;
                }
            }
        }
        for entry in external_entries {
            lib.db
                .remove_mod(entry.id)
                .map_err(|e| format!("移除外部 Mod 索引失败：{e}"))?;
            liquimod_core::thumbs::remove_thumbnail(&lib.layout.root, entry.id);
        }
        drop(lib);

        let mut guard = lock_mutex(&config, "config")?;
        let mut latest = guard.clone();
        if latest.active_game != game_id {
            return Err("配置在移除外部 Mod 源期间发生变化，请重试".to_string());
        }
        let before = latest.mod_sources.len();
        latest
            .mod_sources
            .retain(|value| normalized_for_compare(value) != requested);
        if latest.mod_sources.len() == before {
            return Ok(config_dto(&latest));
        }
        latest
            .save_to(&config_path)
            .map_err(|e| format!("保存外部 Mod 源配置失败：{e}"))?;
        let dto = config_dto(&latest);
        *guard = latest;
        Ok(dto)
    })
    .await
    .map_err(|e| format!("移除外部 Mod 源任务失败：{e}"))??;
    crate::start_watcher(&app, state.inner());
    Ok(result)
}

#[tauri::command]
pub async fn get_storage_info(state: tauri::State<'_, AppState>) -> Result<StorageInfoDto, String> {
    let (library_root, previous_library_root, storage_root) = {
        let config = lock_mutex(&state.config, "config")?;
        (
            config.library_root.clone(),
            config.previous_library_root.clone(),
            config.data_root(),
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        let stats = liquimod_core::storage::storage_stats(&library_root)
            .map_err(|e| format!("统计仓库失败：{e}"))?;
        Ok(StorageInfoDto {
            storage_root: storage_root.display().to_string(),
            library_root: library_root.display().to_string(),
            previous_library_root: previous_library_root.map(|p| p.display().to_string()),
            files: stats.files,
            bytes: stats.bytes,
            available_bytes: stats.available_bytes,
            recommended_root: Config::preferred_data_root().display().to_string(),
        })
    })
    .await
    .map_err(|e| format!("统计仓库任务失败：{e}"))?
}

#[tauri::command]
pub async fn migrate_storage(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    target_root: String,
) -> Result<StorageMigrationDto, String> {
    ensure_game_stopped(state.inner(), "迁移数据仓库")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "迁移数据仓库")?;
    migrate_storage_inner(&app, state.inner(), target_root).await
}

async fn migrate_storage_inner(
    app: &tauri::AppHandle,
    state: &AppState,
    target_root: String,
) -> Result<StorageMigrationDto, String> {
    let target_root = PathBuf::from(target_root.trim());
    if target_root.as_os_str().is_empty() {
        return Err("请选择新的数据存储目录".to_string());
    }

    let old_watcher = lock_mutex(&state.watcher, "watcher")?.take();
    drop(old_watcher);
    let library = std::sync::Arc::clone(&state.library);
    let config = std::sync::Arc::clone(&state.config);
    let config_path = state.config_path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let old_config = lock_mutex(&config, "config")?.clone();
        let game_id = old_config.active_game.clone();
        let game = games::adapter(&game_id);
        old_config.check_library_location(
            &Config::config_root(&config_path),
            &target_root.join("Library"),
        )?;
        let old_library_root = old_config.library_root.clone();
        let old_managed_migoto = old_config.managed_migoto_dir();
        let managed_migoto = old_config
            .mods_dir
            .as_deref()
            .and_then(Path::parent)
            .is_some_and(|parent| {
                normalized_for_compare(parent) == normalized_for_compare(&old_managed_migoto)
            });

        if managed_migoto {
            liquimod_core::storage::validate_managed_copy_target(
                &old_managed_migoto,
                &target_root.join("3DMigoto"),
            )
            .map_err(|e| format!("3DMigoto 迁移失败：{e}"))?;
        }
        let (report, source_changes) = {
            let library_guard = lock_mutex(&library, "library")?;
            let source_changes = library_guard
                .db
                .migration_revision()
                .map_err(|e| format!("读取原仓库版本失败：{e}"))?;
            let report = liquimod_core::storage::migrate_library(&library_guard, &target_root)
                .map_err(|e| format!("仓库迁移失败：{e}"))?;
            (report, source_changes)
        };
        let created_library_root = report.library_root.clone();
        // Use the same canonical data root for the library and the runtime. Windows
        // may spell the same chosen path as C:\... and \\?\C:\... respectively.
        let target_root = report
            .library_root
            .parent()
            .ok_or_else(|| "目标仓库缺少数据根目录".to_string())?
            .to_path_buf();
        let new_managed_migoto = target_root.join("3DMigoto");
        let mut new_migoto_owned = false;
        let cleanup_created = |new_migoto_owned| {
            let _ = std::fs::remove_dir_all(&created_library_root);
            if new_migoto_owned {
                let _ = std::fs::remove_dir_all(&new_managed_migoto);
            }
        };

        let prepared = (|| -> Result<(Library, Config), String> {
            if managed_migoto {
                let destination_was_absent = !new_managed_migoto.exists();
                let source_exists = old_managed_migoto.is_dir();
                liquimod_core::storage::copy_managed_directory(
                    &old_managed_migoto,
                    &new_managed_migoto,
                )
                .map_err(|error| format!("3DMigoto 迁移失败：{error}"))?;
                new_migoto_owned = source_exists || destination_was_absent;
                liquimod_core::migoto_sync::init_migoto_workspace_for(
                    &new_managed_migoto,
                    game.core_package_name(),
                )
                .map_err(|e| format!("初始化迁移后的 3DMigoto 失败：{e}"))?;
            }
            let new_library = Library::open_for(&report.library_root, game.fixed_categories())
                .map_err(|e| format!("无法打开迁移后的仓库：{e}"))?;
            new_library
                .db
                .verify_integrity()
                .map_err(|e| format!("迁移后的数据库校验失败：{e}"))?;
            let mut next_config = old_config.clone();
            next_config.previous_library_root = Some(old_library_root.clone());
            next_config.library_root = report.library_root.clone();
            next_config.storage_migrated = true;
            if managed_migoto {
                next_config.mods_dir = Some(new_managed_migoto.join("Mods"));
                next_config.loader_exe = None;
            }
            Ok((new_library, next_config))
        })();
        let (new_library, prepared_config) = match prepared {
            Ok(value) => value,
            Err(error) => {
                cleanup_created(new_migoto_owned);
                return Err(error);
            }
        };
        let process_names = configured_game_process_names(&old_config);
        let process_refs: Vec<&str> = process_names.iter().map(String::as_str).collect();

        let commit = (|| -> Result<Config, String> {
            if is_game_running(&process_refs) {
                return Err("检测到游戏已运行，仓库未切换，请退出游戏后重试".to_string());
            }
            let mut guard = lock_mutex(&config, "config")?;
            let mut merged = guard.clone();
            if merged.active_game != game_id
                || merged.library_root != old_library_root
                || merged.mods_dir != old_config.mods_dir
            {
                return Err("迁移期间仓库或游戏配置发生变化，请重试".to_string());
            }
            let mut library_guard = lock_mutex(&library, "library")?;
            if library_guard
                .db
                .migration_revision()
                .map_err(|e| format!("检查原仓库版本失败：{e}"))?
                != source_changes
            {
                return Err("复制后原仓库发生变化，原数据已保留，请重试".to_string());
            }
            merged.previous_library_root = prepared_config.previous_library_root.clone();
            merged.library_root = prepared_config.library_root.clone();
            merged.storage_migrated = true;
            if managed_migoto {
                merged.mods_dir = prepared_config.mods_dir.clone();
                merged.loader_exe = None;
            }
            merged
                .save_to(&config_path)
                .map_err(|error| format!("保存新存储配置失败：{error}"))?;
            *guard = merged.clone();
            *library_guard = new_library;
            Ok(merged)
        })();
        let next_config = match commit {
            Ok(config) => config,
            Err(error) => {
                cleanup_created(new_migoto_owned);
                return Err(error);
            }
        };

        let deployment_warning = if !next_config.has_runtime() {
            None
        } else {
            if let Err(error) = liquimod_core::migoto_sync::seed_bundled_packages_for(
                &target_root,
                games::adapter(&next_config.active_game).core_package_name(),
            ) {
                tracing::warn!("seed bundled packages after storage migration failed: {error}");
            }
            let asset_root = next_config.data_root().join("GameAssets");
            if let Err(error) = std::fs::create_dir_all(&asset_root) {
                tracing::warn!(
                    "creating GameAssets directory after storage migration failed: {error}"
                );
            }
            liquimod_core::games::set_asset_root_for(&next_config.active_game, asset_root);
            games::adapter(&next_config.active_game).reload();
            if is_game_running(&process_refs) {
                Some("检测到游戏已运行，仓库已迁移，请退出游戏后修复部署。".to_string())
            } else {
                let library_guard = lock_mutex(&library, "library")?;
                next_config.mods_dir.as_deref().and_then(|mods_dir| {
                    Deployer::new(&library_guard, mods_dir)
                        .reconcile()
                        .err()
                        .map(|e| format!("仓库已迁移，但部署对账需要稍后重试：{e}"))
                })
            }
        };
        Ok(StorageMigrationDto {
            storage_root: target_root.display().to_string(),
            library_root: report.library_root.display().to_string(),
            copied_files: report.copied_files,
            copied_bytes: report.copied_bytes,
            managed_migoto_migrated: managed_migoto,
            deployment_warning,
        })
    })
    .await
    .map_err(|e| format!("仓库迁移任务失败：{e}"));
    crate::start_watcher(app, state);
    result?
}

#[tauri::command]
pub async fn cleanup_previous_library(state: tauri::State<'_, AppState>) -> Result<u64, String> {
    ensure_game_stopped(state.inner(), "清理旧仓库")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "清理旧仓库")?;
    let config = std::sync::Arc::clone(&state.config);
    let config_path = state.config_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (previous, library_root) = {
            let config = lock_mutex(&config, "config")?;
            let previous = config
                .previous_library_root
                .clone()
                .ok_or_else(|| "没有可清理的旧仓库".to_string())?;
            (previous, config.library_root.clone())
        };
        if !previous.exists() {
            // 迁移记录可能指向已经被用户手动移走的旧仓库。这里只清理陈旧元数据，
            // 不尝试删除不存在的路径，也不放宽后续真实目录的安全校验。
            let mut guard = lock_mutex(&config, "config")?;
            let mut latest = guard.clone();
            if latest.previous_library_root.as_deref() != Some(previous.as_path()) {
                return Ok(0);
            }
            latest.previous_library_root = None;
            latest
                .save_to(&config_path)
                .map_err(|e| format!("保存清理状态失败：{e}"))?;
            *guard = latest;
            return Ok(0);
        }
        if previous == library_root
            || previous.file_name().and_then(|name| name.to_str()) != Some("Library")
            || !previous.join("liquimod.db").is_file()
        {
            return Err("旧仓库路径校验失败，已阻止删除".to_string());
        }
        let stats = liquimod_core::storage::storage_stats(&previous)
            .map_err(|e| format!("统计旧仓库失败：{e}"))?;
        std::fs::remove_dir_all(&previous)
            .map_err(|e| format!("删除旧仓库失败，可能仍有文件被占用：{e}"))?;
        let mut guard = lock_mutex(&config, "config")?;
        let mut latest = guard.clone();
        if latest.previous_library_root.as_deref() == Some(previous.as_path()) {
            latest.previous_library_root = None;
            latest
                .save_to(&config_path)
                .map_err(|e| format!("保存清理状态失败：{e}"))?;
            *guard = latest;
        }
        Ok(stats.bytes)
    })
    .await
    .map_err(|e| format!("旧仓库清理任务失败：{e}"))?
}

#[tauri::command]
pub fn set_auto_enable(state: tauri::State<AppState>, enabled: bool) -> Result<ConfigDto, String> {
    let mut config = runtime_config(&state)?;
    config.auto_enable = enabled;
    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    tracing::info!("auto_enable = {enabled}");
    Ok(config_dto(&config))
}

#[tauri::command]
pub fn set_warn_multiple_mods(
    state: tauri::State<AppState>,
    enabled: bool,
) -> Result<ConfigDto, String> {
    let mut config = lock_mutex(&state.config, "config")?;
    config.warn_multiple_mods = enabled;
    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    tracing::info!("warn_multiple_mods = {enabled}");
    Ok(config_dto(&config))
}

#[tauri::command]
pub async fn set_theme(
    state: tauri::State<'_, AppState>,
    theme: Option<String>,
    appearance: Option<Appearance>,
) -> Result<ConfigDto, String> {
    let config = state.config.clone();
    let path = state.config_path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut current = lock_mutex(&config, "config")?;
        save_theme(&mut current, &path, theme, appearance)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn save_theme(
    current: &mut Config,
    path: &Path,
    theme: Option<String>,
    appearance: Option<Appearance>,
) -> Result<ConfigDto, String> {
    if theme.is_none() && appearance.is_none() {
        return Err("请选择明暗模式或视觉风格".into());
    }
    let mut next = current.clone();
    if let Some(theme) = theme {
        if !matches!(theme.as_str(), "auto" | "light" | "dark") {
            return Err("主题只能是 auto / light / dark".into());
        }
        next.theme = theme;
    }
    if let Some(appearance) = appearance {
        next.appearance = appearance;
    }
    next.save_to(path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    *current = next;
    Ok(config_dto(current))
}

#[tauri::command]
pub fn set_character_category_name(
    state: tauri::State<AppState>,
    name: String,
) -> Result<ConfigDto, String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("名称不能为空".to_string());
    }
    let mut config = lock_mutex(&state.config, "config")?;
    config.character_category_name = name;
    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    Ok(config_dto(&config))
}

#[tauri::command]
pub async fn choose_game_exe(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
    game: Option<String>,
) -> Result<ConfigDto, String> {
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "更改游戏路径")?;
    ensure_game_stopped(&state, "更改游戏路径")?;
    let active = runtime_config(&state)?.active_game.clone();
    if game.as_ref().is_some_and(|id| id != &active) {
        return Err("当前游戏已切换，请重新选择游戏程序。".to_string());
    }
    let config = std::sync::Arc::clone(&state.config);
    let file = state.config_path.clone();
    let dto = tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(path);
        liquimod_core::discovery::validate_game_entry(&p, &active)?;
        let mut current = lock_mutex(&config, "config")?;
        if current.active_game != active {
            return Err("当前游戏已切换，请重新选择游戏程序。".to_string());
        }
        let mut next = current.clone();
        next.game_exe = Some(p);
        next.save_to(&file)
            .map_err(|e| format!("配置保存失败：{e}"))?;
        *current = next;
        Ok(config_dto(&current))
    })
    .await
    .map_err(|e| format!("检查游戏路径失败：{e}"))??;
    crate::start_game_watchdog(&app, state.inner());
    Ok(dto)
}

#[tauri::command]
pub fn init_migoto_workspace(
    state: tauri::State<AppState>,
    target_dir: String,
) -> Result<String, String> {
    let p = PathBuf::from(target_dir);
    let game_id = runtime_config(&state)?.active_game.clone();
    let core = games::adapter(&game_id).core_package_name();
    let ini = liquimod_core::migoto_sync::init_migoto_workspace_for(&p, core)
        .map_err(|e| e.to_string())?;
    Ok(ini.display().to_string())
}

#[tauri::command]
pub async fn check_migoto_update(
    state: tauri::State<'_, AppState>,
) -> Result<liquimod_core::migoto_sync::MigotoReleaseInfo, String> {
    let (token, mirror, game_id) = {
        let config = runtime_config(&state)?;
        let t = if config.github_token.is_empty() {
            None
        } else {
            Some(config.github_token.clone())
        };
        let m = if config.github_mirror.is_empty() {
            None
        } else {
            Some(config.github_mirror.clone())
        };
        (t, m, config.active_game.clone())
    };

    liquimod_core::migoto_sync::PackageKind::game_core(games::adapter(&game_id).core_package_name())
        .map_err(|e| e.to_string())?
        .check_latest(token.as_deref(), mirror.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_xxmi_update(
    state: tauri::State<'_, AppState>,
) -> Result<liquimod_core::migoto_sync::MigotoReleaseInfo, String> {
    let (token, mirror) = {
        let config = runtime_config(&state)?;
        (
            (!config.github_token.is_empty()).then(|| config.github_token.clone()),
            (!config.github_mirror.is_empty()).then(|| config.github_mirror.clone()),
        )
    };
    liquimod_core::migoto_sync::check_latest_xxmi_release(token.as_deref(), mirror.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_core_package_status(
    state: tauri::State<'_, AppState>,
) -> Result<Vec<liquimod_core::migoto_sync::PackageStatus>, String> {
    let (data_root, core) = {
        let config = runtime_config(&state)?;
        (
            config.data_root(),
            games::adapter(&config.active_game)
                .core_package_name()
                .to_string(),
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        liquimod_core::migoto_sync::package_statuses_for(&data_root, &core)
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreInstallTarget {
    game: String,
    package: String,
    tag: String,
    request_id: String,
}

fn validate_core_install_target(
    target: &CoreInstallTarget,
    active_game: &str,
) -> Result<(), String> {
    if target.game != active_game || !games::supports_runtime(active_game) {
        return Err("当前游戏已切换，请重新检查组件版本。".to_owned());
    }
    if target.package != "XXMI" && target.package != games::adapter(active_game).core_package_name()
    {
        return Err("所选组件不属于当前游戏。".to_owned());
    }
    if target.tag.trim().is_empty() {
        return Err("尚未确认组件版本。".to_owned());
    }
    Ok(())
}

fn verify_confirmed_release(target: &CoreInstallTarget, published_tag: &str) -> Result<(), String> {
    if target.tag == published_tag {
        Ok(())
    } else {
        Err("官方版本已变化，请重新检查并确认新版本。".to_owned())
    }
}

async fn install_latest_core_package(
    app: &tauri::AppHandle,
    state: &AppState,
    package: liquimod_core::migoto_sync::PackageKind,
    target: Option<CoreInstallTarget>,
) -> Result<ConfigDto, String> {
    let _launch_guard = LaunchExclusiveGuard::acquire(state, "安装运行组件")?;
    ensure_game_stopped(state, "安装运行组件")?;
    let (data_root, token, mirror, config_path, configured_game) = {
        let config = runtime_config(state)?;
        if let Some(target) = &target {
            validate_core_install_target(target, &config.active_game)?;
        }
        if package.name() != "XXMI"
            && package.name() != games::adapter(&config.active_game).core_package_name()
        {
            return Err("所选运行组件与当前游戏不匹配。".to_owned());
        }
        (
            config.data_root(),
            (!config.github_token.is_empty()).then(|| config.github_token.clone()),
            (!config.github_mirror.is_empty()).then(|| config.github_mirror.clone()),
            state.config_path.clone(),
            config.game_exe.clone(),
        )
    };
    let release = package
        .check_latest(token.as_deref(), mirror.as_deref())
        .await
        .map_err(|e| e.to_string())?;
    if release.package != package.name() {
        return Err("组件来源与已选择的游戏不一致。".to_owned());
    }
    if let Some(target) = &target {
        verify_confirmed_release(target, &release.tag_name)?;
    }
    ensure_game_stopped(state, "安装运行组件")?;
    let request_id = target.as_ref().map(|target| target.request_id.clone());
    let (tx, mut rx) = tokio::sync::mpsc::channel(32);
    let app2 = app.clone();
    let forward_task = tokio::spawn(async move {
        while let Some(progress) = rx.recv().await {
            if let Some(id) = &request_id {
                let _ = app2.emit(
                    "core-install-progress",
                    serde_json::json!({ "request_id": id, "progress": &progress }),
                );
            }
            let _ = app2.emit("migoto-download-progress", progress);
        }
    });
    let running = std::sync::Arc::clone(&state.game_running);
    let result = liquimod_core::migoto_sync::install_official_package(
        &release,
        &data_root,
        mirror.as_deref(),
        token.as_deref(),
        Some(tx),
        move || {
            if running.load(Ordering::Acquire) {
                return Err(std::io::Error::other("游戏已运行，组件文件未被替换。"));
            }
            let mut names = all_known_game_process_names();
            if let Some(name) = configured_game
                .as_ref()
                .and_then(|path| path.file_name())
                .and_then(|name| name.to_str())
            {
                names.push(name.to_owned());
            }
            let refs: Vec<&str> = names.iter().map(String::as_str).collect();
            if liquimod_core::refresh::is_game_running(&refs) {
                return Err(std::io::Error::other(
                    "检测到游戏已运行，组件文件未被替换。",
                ));
            }
            Ok(())
        },
    )
    .await
    .map_err(|e| e.to_string());
    let _ = forward_task.await;
    result?;

    let mut config = lock_mutex(&state.config, "config")?;
    if target.is_none() {
        config.mods_dir = Some(liquimod_core::migoto_sync::runtime_paths(&data_root).mods_dir);
    }
    let updates_game_core = package != liquimod_core::migoto_sync::PackageKind::Xxmi;
    if updates_game_core {
        config.migoto_version = Some(release.tag_name.clone());
    }
    if target.is_none() || updates_game_core {
        config
            .save_to(&config_path)
            .map_err(|e| format!("保存核心版本配置失败：{e}"))?;
    }
    let dto = config_dto(&config);
    drop(config);
    if target.is_none() {
        crate::start_watcher(app, state);
    }
    Ok(dto)
}

#[tauri::command]
pub async fn install_core_package(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    target: CoreInstallTarget,
) -> Result<ConfigDto, String> {
    use liquimod_core::migoto_sync::PackageKind;
    let package =
        PackageKind::from_name(&target.package).ok_or_else(|| "未知运行组件。".to_owned())?;
    install_latest_core_package(&app, state.inner(), package, Some(target)).await
}

#[tauri::command]
pub async fn install_xxmi_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "更新 XXMI 核心")?;
    install_latest_core_package(
        &app,
        state.inner(),
        liquimod_core::migoto_sync::PackageKind::Xxmi,
        None,
    )
    .await
}

#[tauri::command]
pub async fn install_srmi_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "更新 SRMI 核心")?;
    install_latest_core_package(
        &app,
        state.inner(),
        liquimod_core::migoto_sync::PackageKind::Srmi,
        None,
    )
    .await
}

#[tauri::command]
pub async fn install_gimi_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "更新 GIMI 核心")?;
    install_latest_core_package(
        &app,
        state.inner(),
        liquimod_core::migoto_sync::PackageKind::Gimi,
        None,
    )
    .await
}

#[tauri::command]
pub async fn install_migoto_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    _download_url: String,
    _version_tag: Option<String>,
) -> Result<ConfigDto, String> {
    let core = {
        let config = runtime_config(&state)?;
        liquimod_core::migoto_sync::PackageKind::game_core(
            games::adapter(&config.active_game).core_package_name(),
        )
        .map_err(|e| e.to_string())?
    };
    install_latest_core_package(&app, state.inner(), core, None).await
}

#[tauri::command]
pub fn switch_to_managed_migoto(
    app: tauri::AppHandle,
    state: tauri::State<AppState>,
) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "切换托管 3DMigoto")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "切换托管 3DMigoto")?;
    let (def_dir, game_id) = {
        let config = runtime_config(&state)?;
        (config.managed_migoto_dir(), config.active_game.clone())
    };
    let core = games::adapter(&game_id).core_package_name();
    let _ = liquimod_core::migoto_sync::init_migoto_workspace_for(&def_dir, core)
        .map_err(|e| format!("初始化内置 3Dmigoto 失败：{e}"))?;

    let mut cfg = runtime_config(&state)?;
    let mods_dir = def_dir.join("Mods");
    cfg.mods_dir = Some(mods_dir);
    cfg.loader_exe = None;

    cfg.save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    let dto = config_dto(&cfg);
    drop(cfg);

    crate::start_watcher(&app, state.inner());
    Ok(dto)
}

#[derive(Debug, serde::Serialize)]
pub struct MigrateResultDto {
    pub total_found: usize,
    pub migrated_count: usize,
    pub failed_count: usize,
    pub errors: Vec<String>,
}

#[tauri::command]
pub async fn migrate_mods_from_old_migoto(
    state: tauri::State<'_, AppState>,
    old_dir: String,
) -> Result<MigrateResultDto, String> {
    ensure_game_stopped(state.inner(), "迁移旧版 3DMigoto Mods")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "迁移旧版 3DMigoto Mods")?;
    let library = std::sync::Arc::clone(&state.library);
    let game_id = runtime_config(&state)?.active_game.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let game = games::adapter(&game_id);
        let p = PathBuf::from(old_dir);
        let mods_path = if p.join("Mods").is_dir() {
            p.join("Mods")
        } else {
            p
        };

        if !mods_path.is_dir() {
            return Err("指定的旧目录不存在或不包含 Mods 文件夹".to_string());
        }

        let lib = lock_mutex(&library, "library")?;
        let mut total_found = 0;
        let mut migrated_count = 0;
        let mut failed_count = 0;
        let mut errors = Vec::new();

        if let Ok(entries) = std::fs::read_dir(&mods_path) {
            for entry in entries.flatten() {
                let path = entry.path();
                // 安全防御 (LM-P2-014): 使用 symlink_metadata 严禁 follow symlink 误把软链接当实体复制
                if let Ok(ft) = entry.file_type() {
                    if ft.is_symlink() || !ft.is_dir() {
                        continue;
                    }
                } else if let Ok(meta) = std::fs::symlink_metadata(&path) {
                    if meta.file_type().is_symlink() || !meta.is_dir() {
                        continue;
                    }
                } else {
                    continue;
                }

                let folder_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if folder_name.is_empty()
                    || folder_name.starts_with('.')
                    || folder_name.eq_ignore_ascii_case("disabled")
                {
                    continue;
                }

                total_found += 1;

                // 1. 尝试推断角色/武器
                let character = liquimod_core::games::infer_character(&path, game)
                    .unwrap_or_else(|| "others".to_string());

                // 2. 清洗 Mod 名
                let mod_name = folder_name.to_string();

                // 3. 复制并收录到 Library
                match lib.add_folder(&path, &character, &mod_name) {
                    Ok(_) => {
                        migrated_count += 1;
                    }
                    Err(e) => {
                        failed_count += 1;
                        errors.push(format!("{}: {}", folder_name, e));
                    }
                }
            }
        }

        // 统一自动归类
        let _ = sync_mod_categories(&lib, game);

        Ok(MigrateResultDto {
            total_found,
            migrated_count,
            failed_count,
            errors,
        })
    })
    .await
    .map_err(|e| format!("迁移任务失败：{e}"))?
}

#[tauri::command]
pub fn set_work_mode(state: tauri::State<AppState>, mode: String) -> Result<ConfigDto, String> {
    ensure_game_stopped(state.inner(), "切换工作模式")?;
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "切换工作模式")?;
    if !["play", "dev"].contains(&mode.as_str()) {
        return Err("工作模式只能是 play 或 dev".to_string());
    }
    let mut config = runtime_config(&state)?;
    config.work_mode = mode.clone();

    // 若已配置 3Dmigoto 目录，顺带实时更新 d3dx.ini
    if let Some(mods_dir) = &config.mods_dir {
        if let Some(parent) = mods_dir.parent() {
            let ini = parent.join("d3dx.ini");
            if ini.is_file() {
                let m = match mode.as_str() {
                    "dev" => liquimod_core::d3d::MigotoWorkMode::Dev,
                    _ => liquimod_core::d3d::MigotoWorkMode::Play,
                };
                let _ = liquimod_core::d3d::update_d3dx_ini_mode(&ini, m);
            }
        }
    }

    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    Ok(config_dto(&config))
}

#[tauri::command]
pub fn set_injection_delay(
    state: tauri::State<AppState>,
    delay_ms: u64,
) -> Result<ConfigDto, String> {
    let mut config = runtime_config(&state)?;
    config.injection_delay_ms = delay_ms.min(10000);
    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    Ok(config_dto(&config))
}

#[tauri::command]
pub fn set_github_token(state: tauri::State<AppState>, token: String) -> Result<ConfigDto, String> {
    let mut config = lock_mutex(&state.config, "config")?;
    config.github_token = token.trim().to_string();
    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    Ok(config_dto(&config))
}

#[tauri::command]
pub fn set_github_mirror(
    state: tauri::State<AppState>,
    mirror: String,
) -> Result<ConfigDto, String> {
    let mut config = lock_mutex(&state.config, "config")?;
    config.github_mirror = mirror.trim().to_string();
    config
        .save_to(&state.config_path)
        .map_err(|e| format!("配置保存失败：{e}"))?;
    Ok(config_dto(&config))
}

#[tauri::command]
pub fn inspect_3dmigoto_dir(path: String) -> Result<MigotoInspectDto, String> {
    let p = PathBuf::from(path);
    let info = liquimod_core::d3d::inspect_migoto_dir(&p).map_err(|e| e.to_string())?;
    Ok(MigotoInspectDto {
        root: info.root.display().to_string(),
        ini_path: info.ini_path.display().to_string(),
        game_exe: info.game_exe.map(|p| p.display().to_string()),
        loader_exe: info.loader_exe.map(|p| p.display().to_string()),
        mods_dir: info.mods_dir.map(|p| p.display().to_string()),
    })
}

#[tauri::command]
pub fn import_3dmigoto_dir(
    app: tauri::AppHandle,
    state: tauri::State<AppState>,
    path: String,
) -> Result<ConfigDto, String> {
    drop(runtime_config(&state)?);
    let p = PathBuf::from(path);
    let info = liquimod_core::d3d::inspect_migoto_dir(&p).map_err(|e| e.to_string())?;

    let dto = {
        let mut config = runtime_config(&state)?;
        if let Some(game_exe) = info.game_exe {
            liquimod_core::discovery::validate_game_entry(&game_exe, &config.active_game)?;
            config.game_exe = Some(game_exe);
        }
        // 导入旧配置只读取游戏路径；运行时始终使用 LiquiMod 自己的
        // 3DMigoto 工作区，旧 Loader.exe 不再进入启动链。
        config.mods_dir = Some(config.managed_mods_dir());
        config.loader_exe = None;
        config
            .save_to(&state.config_path)
            .map_err(|e| format!("配置保存失败：{e}"))?;
        config_dto(&config)
    };

    crate::start_watcher(&app, state.inner());
    Ok(dto)
}

#[cfg(test)]
mod theme_tests {
    use super::*;

    #[test]
    fn style_and_mode_persist_independently_across_games() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut cfg = Config::load_from(&path);
        assert_eq!(cfg.appearance, Appearance::Classic);
        let dto = save_theme(&mut cfg, &path, None, Some(Appearance::Glass)).unwrap();
        assert_eq!(dto.theme, "auto");
        assert_eq!(dto.appearance, Appearance::Glass);
        let mut cfg = Config::load_from(&path);
        cfg.switch_active_game("genshin", dir.path()).unwrap();
        let dto = save_theme(&mut cfg, &path, Some("dark".into()), None).unwrap();
        assert_eq!(dto.appearance, Appearance::Glass);
        let mut cfg = Config::load_from(&path);
        assert_eq!(cfg.theme, "dark");
        assert_eq!(cfg.appearance, Appearance::Glass);
        save_theme(&mut cfg, &path, None, Some(Appearance::Classic)).unwrap();
        let cfg = Config::load_from(&path);
        assert_eq!(cfg.theme, "dark");
        assert_eq!(cfg.appearance, Appearance::Classic);
        assert_eq!(cfg.active_game, "genshin");
    }

    #[test]
    fn rejected_or_failed_update_leaves_live_and_saved_preferences_unchanged() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let mut cfg = Config::load_from(&path);
        cfg.save_to(&path).unwrap();
        let original = cfg.clone();
        let bytes = std::fs::read(&path).unwrap();
        assert!(save_theme(&mut cfg, &path, None, None).is_err());
        assert!(save_theme(&mut cfg, &path, Some("glass".into()), None).is_err());
        let invalid = path.join("config.json");
        assert!(save_theme(
            &mut cfg,
            &invalid,
            Some("dark".into()),
            Some(Appearance::Glass)
        )
        .is_err());
        assert_eq!(original, cfg);
        assert_eq!(bytes, std::fs::read(&path).unwrap());
    }
}

#[cfg(test)]
mod core_install_tests {
    use super::*;

    #[test]
    fn every_game_accepts_only_its_core_and_shared_component() {
        for (id, core) in [
            ("hsr", "SRMI"),
            ("genshin", "GIMI"),
            ("zzz", "ZZMI"),
            ("wuwa", "WWMI"),
            ("invalid", ""),
        ] {
            for name in ["SRMI", "GIMI", "ZZMI", "WWMI", "XXMI", "Unknown"] {
                let target = CoreInstallTarget {
                    game: id.into(),
                    package: name.into(),
                    tag: "v1.0".into(),
                    request_id: "test".into(),
                };
                assert_eq!(
                    validate_core_install_target(&target, id).is_ok(),
                    !core.is_empty() && (name == core || name == "XXMI")
                );
            }
        }
    }

    #[test]
    fn confirmed_version_is_scoped_to_the_active_game_and_component() {
        let mut target = CoreInstallTarget {
            game: "genshin".into(),
            package: "GIMI".into(),
            tag: "v8.9.6".into(),
            request_id: "settings-test".into(),
        };
        assert!(validate_core_install_target(&target, "genshin").is_ok());
        assert!(validate_core_install_target(&target, "hsr").is_err());
        assert!(verify_confirmed_release(&target, "v8.9.6").is_ok());
        assert!(verify_confirmed_release(&target, "v8.9.7").is_err());
        target.package = "SRMI".into();
        assert!(validate_core_install_target(&target, "genshin").is_err());
    }
}
