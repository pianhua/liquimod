mod commands;
mod config;
mod desktop;
mod state;
#[cfg(target_os = "windows")]
mod taskbar_icon;

use state::{lock_mutex, AppState};
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, Manager};

/// 对账并求增量（纯函数，便于单测）：返回 (added, removed) 为 (character, name) 集合差集大小。
pub fn reconcile_and_diff(
    lib: &liquimod_core::library::Library,
    mods_dir: Option<&std::path::Path>,
) -> Result<(usize, usize), String> {
    reconcile_and_diff_with_deploy(lib, mods_dir, true)
}

/// 扫描库并可选地对齐物理部署。游戏运行期间只允许更新索引，避免外部文件监控
/// 绕过命令层防呆而重建已支持的 Junction 部署目录。
pub fn reconcile_and_diff_with_deploy(
    lib: &liquimod_core::library::Library,
    mods_dir: Option<&std::path::Path>,
    deploy: bool,
) -> Result<(usize, usize), String> {
    reconcile_and_diff_with_sources(lib, mods_dir, &[], deploy)
}

/// 扫描托管库与配置的外部源，并按需重建 3Dmigoto 运行入口（默认崩铁）。
pub fn reconcile_and_diff_with_sources(
    lib: &liquimod_core::library::Library,
    mods_dir: Option<&std::path::Path>,
    external_sources: &[std::path::PathBuf],
    deploy: bool,
) -> Result<(usize, usize), String> {
    reconcile_and_diff_for_game(
        lib,
        liquimod_core::games::adapter("hsr"),
        mods_dir,
        external_sources,
        deploy,
    )
}

/// 按指定游戏适配器扫描托管库与外部源，并归类、对齐部署。
pub fn reconcile_and_diff_for_game(
    lib: &liquimod_core::library::Library,
    game: &dyn liquimod_core::games::Game,
    mods_dir: Option<&std::path::Path>,
    external_sources: &[std::path::PathBuf],
    deploy: bool,
) -> Result<(usize, usize), String> {
    use std::collections::HashSet;
    let key = |m: &liquimod_core::models::ModEntry| (m.character.clone(), m.name.clone());
    let before: HashSet<_> = lib
        .list()
        .map_err(|e| e.to_string())?
        .iter()
        .map(key)
        .collect();
    let scanned = lib
        .scan_with_sources(external_sources, game)
        .map_err(|e| format!("Mod 库扫描失败：{e}"))?;
    // 扫描后统一归类（仅对未分类 Mod 赋初始分类）
    commands::sync_mod_categories(lib, game).map_err(|e| format!("分类对齐失败：{e}"))?;
    if deploy && liquimod_core::games::supports_runtime(game.id()) {
        if let Some(dir) = mods_dir {
            liquimod_core::deploy::Deployer::new(lib, dir)
                .reconcile()
                .map_err(|e| format!("部署状态对齐失败：{e}"))?;
        }
    }
    let after: HashSet<_> = scanned.iter().map(key).collect();
    Ok((
        after.difference(&before).count(),
        before.difference(&after).count(),
    ))
}

/// （重）启动目录监控：变动 → 对账 → emit library-changed（added/removed 为 Mod 增量）。
/// 绝不改动用户文件：scan 只对账 DB，reconcile 只清指向仓库内的孤儿链接。
pub fn start_watcher(app: &tauri::AppHandle, state: &AppState) {
    let (root, mods_dir, configured_sources, game_id) = {
        let Ok(cfg) = lock_mutex(&state.config, "config") else {
            let _ = app.emit(
                "liquimod-toast",
                "应用配置状态已损坏，无法启动目录监控".to_string(),
            );
            return;
        };
        (
            cfg.library_root.clone(),
            cfg.mods_dir.clone(),
            cfg.mod_sources.clone(),
            cfg.active_game.clone(),
        )
    };
    let library = Arc::clone(&state.library);
    let mut external_sources = configured_sources.clone();
    let existing_external_sources = match lock_mutex(&library, "library") {
        Ok(lib) => lib.list().unwrap_or_default(),
        Err(error) => {
            tracing::error!("{error}");
            let _ = app.emit(
                "liquimod-toast",
                "Mod 库状态已损坏，无法启动目录监控".to_string(),
            );
            return;
        }
    };
    external_sources.extend(
        existing_external_sources
            .into_iter()
            .filter_map(|entry| entry.source_path.map(std::path::PathBuf::from))
            .filter(|path| path.is_dir()),
    );
    let game_running = Arc::clone(&state.game_running);
    let app2 = app.clone();
    let mods_dir2 = mods_dir.clone();
    let external_sources2 = configured_sources.clone();
    let game_id2 = game_id;
    let watcher = liquimod_core::watch::start(root, mods_dir, external_sources, move || {
        let Ok(lib) = lock_mutex(&library, "library") else {
            let _ = app2.emit(
                "liquimod-toast",
                "Mod 库状态已损坏，跳过目录对账".to_string(),
            );
            return;
        };
        let deploy = !game_running.load(std::sync::atomic::Ordering::Relaxed);
        match reconcile_and_diff_for_game(
            &lib,
            liquimod_core::games::adapter(&game_id2),
            mods_dir2.as_deref(),
            &external_sources2,
            deploy,
        ) {
            Ok((added, removed)) => {
                drop(lib);
                tracing::info!("reconcile: +{added} / -{removed}");
                let _ = app2.emit(
                    "library-changed",
                    serde_json::json!({ "added": added, "removed": removed }),
                );
            }
            Err(e) => {
                drop(lib);
                let _ = app2.emit("liquimod-toast", format!("仓库对账失败：{e}"));
            }
        }
    });
    if let Ok(w) = watcher {
        let old = match lock_mutex(&state.watcher, "watcher") {
            Ok(mut guard) => guard.take(),
            Err(error) => {
                tracing::error!("{error}");
                let _ = app.emit(
                    "liquimod-toast",
                    "目录监控状态已损坏，无法替换监控器".to_string(),
                );
                return;
            }
        };
        drop(old); // join 防抖线程在锁外进行
        match lock_mutex(&state.watcher, "watcher") {
            Ok(mut guard) => *guard = Some(w),
            Err(error) => {
                tracing::error!("{error}");
                let _ = app.emit(
                    "liquimod-toast",
                    "目录监控状态已损坏，无法保存监控器".to_string(),
                );
            }
        }
    } else {
        let _ = app.emit(
            "liquimod-toast",
            "目录监控启动失败，本次改动不会被自动侦测".to_string(),
        );
    }
}

/// 启动或重启游戏进程看门狗，只在状态变化时广播事件。
pub fn start_game_watchdog(app: &tauri::AppHandle, state: &AppState) {
    let (process_names, game_id) = {
        let Ok(config) = lock_mutex(&state.config, "config") else {
            tracing::error!("无法读取配置，跳过游戏看门狗启动");
            return;
        };
        (
            commands::configured_game_process_names(&config),
            config.active_game.clone(),
        )
    };
    let running = Arc::clone(&state.game_running);
    let library = Arc::clone(&state.library);
    let config = Arc::clone(&state.config);
    let deferred_runtime_cleanup = Arc::clone(&state.deferred_runtime_cleanup);
    let app2 = app.clone();
    let watchdog = liquimod_core::refresh::GameWatchdog::start(
        process_names,
        Duration::from_secs(2),
        move |is_running| {
            running.store(is_running, std::sync::atomic::Ordering::Relaxed);
            let _ = app2.emit(
                "game-status-changed",
                commands::GameStatusDto {
                    running: is_running,
                },
            );
            if !is_running {
                let library = Arc::clone(&library);
                let config = Arc::clone(&config);
                let deferred_runtime_cleanup = Arc::clone(&deferred_runtime_cleanup);
                let app3 = app2.clone();
                let game_id = game_id.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let (mods_dir, sources) = {
                        let Ok(cfg) = lock_mutex(&config, "config") else {
                            tracing::error!("无法读取配置，跳过游戏退出后的恢复");
                            return;
                        };
                        if cfg.active_game != game_id {
                            // 游戏退出后的延迟恢复不得跨游戏写入刚切换的新仓库。
                            return;
                        }
                        (cfg.mods_dir.clone(), cfg.mod_sources.clone())
                    };
                    let Ok(lib) = lock_mutex(&library, "library") else {
                        tracing::error!("无法读取 Mod 库，跳过游戏退出后的恢复");
                        return;
                    };
                    if let Some(dir) = mods_dir.as_deref() {
                        if let Err(error) =
                            liquimod_core::deploy::Deployer::new(&lib, dir).recover()
                        {
                            let _ = app3
                                .emit("liquimod-toast", format!("游戏退出后事务恢复失败：{error}"));
                        }
                    }
                    match reconcile_and_diff_for_game(
                        &lib,
                        liquimod_core::games::adapter(&game_id),
                        mods_dir.as_deref(),
                        &sources,
                        true,
                    ) {
                        Ok((added, removed)) if added > 0 || removed > 0 => {
                            if let Ok(mut cleanup) =
                                lock_mutex(&deferred_runtime_cleanup, "deferred_runtime_cleanup")
                            {
                                cleanup.clear();
                            } else {
                                tracing::error!("无法更新延迟清理状态");
                            }
                            let _ = app3.emit(
                                "library-changed",
                                serde_json::json!({ "added": added, "removed": removed }),
                            );
                        }
                        Ok(_) => {
                            if let Ok(mut cleanup) =
                                lock_mutex(&deferred_runtime_cleanup, "deferred_runtime_cleanup")
                            {
                                cleanup.clear();
                            } else {
                                tracing::error!("无法更新延迟清理状态");
                            }
                        }
                        Err(error) => {
                            let _ = app3
                                .emit("liquimod-toast", format!("游戏退出后部署对账失败：{error}"));
                        }
                    }
                });
            }
        },
    );
    match lock_mutex(&state.game_watchdog, "game_watchdog") {
        Ok(mut guard) => {
            let old = guard.replace(watchdog);
            drop(guard);
            drop(old);
        }
        Err(error) => tracing::error!("{error}"),
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let log_dir = config::Config::log_dir();
    std::fs::create_dir_all(&log_dir).ok();
    let appender = tracing_appender::rolling::daily(&log_dir, "liquimod.log");
    let (nb, guard) = tracing_appender::non_blocking(appender);
    // guard 需活到 run() 返回：作为局部变量绑定，进程退出时 natural flush 缓冲日志落盘。
    // 勿 mem::forget——那会跳过 flush。
    let _guard = guard;
    tracing_subscriber::fmt()
        .with_writer(nb)
        .with_ansi(false)
        .with_max_level(tracing::Level::INFO)
        .init();
    tracing::info!("LiquiMod starting");
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&["quick"])
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, key, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        desktop::on_shortcut(app, key);
                    }
                })
                .build(),
        )
        .on_menu_event(desktop::menu_event);
    #[cfg(target_os = "windows")]
    let builder = builder.on_window_event(|window, event| {
        if window.label() != "main" {
            return;
        }
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            desktop::close_main(window, api);
        }
        if let tauri::WindowEvent::ScaleFactorChanged { scale_factor, .. } = event {
            taskbar_icon::update(window, *scale_factor);
        }
    });
    builder
        .setup(|app| {
            let app_state = match state::AppState::bootstrap() {
                Ok(state) => state,
                Err(error) => {
                    tracing::error!("应用状态初始化失败：{error}");
                    return Err(Box::new(std::io::Error::other(error)));
                }
            };
            app.manage(app_state);
            app.manage(commands::OnlineState::default());
            // 启动恢复：完成上次崩溃遗留的启停事务（op_log）
            let state = app.state::<AppState>();
            let (mods_dir, process_names, game_id) = match lock_mutex(&state.config, "config") {
                Ok(config) => (
                    config.mods_dir.clone(),
                    commands::configured_game_process_names(&config),
                    config.active_game.clone(),
                ),
                Err(error) => {
                    tracing::error!("{error}");
                    return Err(Box::new(std::io::Error::other(error)));
                }
            };
            let running = {
                let names: Vec<&str> = process_names.iter().map(String::as_str).collect();
                liquimod_core::refresh::is_game_running(&names)
            };
            state
                .game_running
                .store(running, std::sync::atomic::Ordering::Relaxed);
            if let Some(dir) = mods_dir.as_deref() {
                if running {
                    tracing::warn!("game is running; deferred startup deployment recovery");
                } else {
                    let Ok(lib) = lock_mutex(&state.library, "library") else {
                        tracing::error!("无法读取 Mod 库，跳过启动恢复");
                        return Err(Box::new(std::io::Error::other("Mod 库状态已损坏")));
                    };
                    if let Err(e) = liquimod_core::deploy::Deployer::new(&lib, dir).recover() {
                        tracing::warn!("startup recover failed: {e}");
                    }
                }
            }
            // 启动对账：索引库目录、统计大小/文件数、对齐 junction（含应用关闭期间的外部变动）
            {
                let sources = match lock_mutex(&state.config, "config") {
                    Ok(config) => config.mod_sources.clone(),
                    Err(error) => {
                        tracing::error!("{error}");
                        return Err(Box::new(std::io::Error::other(error)));
                    }
                };
                let Ok(lib) = lock_mutex(&state.library, "library") else {
                    let error = "Mod 库状态已损坏";
                    tracing::error!("{error}");
                    return Err(Box::new(std::io::Error::other(error)));
                };
                let deploy = !running;
                match reconcile_and_diff_for_game(
                    &lib,
                    liquimod_core::games::adapter(&game_id),
                    mods_dir.as_deref(),
                    &sources,
                    deploy,
                ) {
                    Ok((added, removed)) => tracing::info!("startup scan: +{added} / -{removed}"),
                    Err(e) => tracing::warn!("startup scan failed: {e}"),
                }
            }
            let app_handle = app.handle().clone();
            let preferences = lock_mutex(&state.config, "config")
                .map_err(std::io::Error::other)?
                .desktop
                .clone();
            desktop::setup(&app_handle, preferences);
            start_watcher(&app_handle, app.state::<AppState>().inner());
            start_game_watchdog(&app_handle, app.state::<AppState>().inner());
            // Windows 11 默认把顶层窗口裁成 8px 圆角；关闭系统裁切（DONOTROUND），
            // 改由网页端 CSS 全权控制圆角，并关掉沿直角窗口矩形的 1px DWM 描边，
            // 避免大圆角玻璃外露出方形细框。Win10 不支持这些属性，静默降级即可。
            #[cfg(target_os = "windows")]
            {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::Graphics::Dwm::{
                    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
                    DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
                };
                match app.get_webview_window("main") {
                    Some(window) => match window.hwnd() {
                        Ok(hwnd) => {
                            taskbar_icon::update(
                                &window.as_ref().window(),
                                window.scale_factor().unwrap_or(1.0),
                            );
                            let hwnd = HWND(hwnd.0 as _);
                            // SAFETY: hwnd 来自 tauri 校验过的主窗口，属性值按正确大小传入；
                            // 失败（如 Win10 不支持该属性）只记录日志，不影响启动。
                            unsafe {
                                let corner = DWMWCP_DONOTROUND;
                                if let Err(error) = DwmSetWindowAttribute(
                                    hwnd,
                                    DWMWA_WINDOW_CORNER_PREFERENCE,
                                    &corner as *const _ as *const core::ffi::c_void,
                                    std::mem::size_of_val(&corner) as u32,
                                ) {
                                    tracing::warn!("设置窗口圆角偏好失败：{error}");
                                }
                                let border = DWMWA_COLOR_NONE;
                                if let Err(error) = DwmSetWindowAttribute(
                                    hwnd,
                                    DWMWA_BORDER_COLOR,
                                    &border as *const _ as *const core::ffi::c_void,
                                    std::mem::size_of_val(&border) as u32,
                                ) {
                                    tracing::warn!("关闭窗口描边失败：{error}");
                                }
                            }
                        }
                        Err(error) => tracing::warn!("获取主窗口句柄失败：{error}"),
                    },
                    None => tracing::warn!("未找到主窗口，跳过 DWM 圆角设置"),
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop::get_desktop_status,
            desktop::set_desktop_options,
            desktop::open_quick_window,
            desktop::show_main_window,
            commands::check_app_update,
            commands::load_online_catalog,
            commands::download_online_file,
            commands::cancel_online_download,
            commands::verify_online_file,
            commands::get_config,
            commands::list_games,
            commands::switch_game,
            commands::choose_mods_dir,
            commands::add_mod_source,
            commands::remove_mod_source,
            commands::get_storage_info,
            commands::migrate_storage,
            commands::cleanup_previous_library,
            commands::get_characters,
            commands::get_weapons,
            commands::list_mods,
            commands::set_mod_enabled,
            commands::set_mod_variant,
            commands::list_import_destinations,
            commands::preview_install,
            commands::install_mod,
            commands::connect_external_mod,
            commands::uninstall_mod,
            commands::list_recycled,
            commands::restore_recycled,
            commands::purge_recycled,
            commands::list_mod_groups,
            commands::edit_mod_group,
            commands::review_library,
            commands::apply_placement,
            commands::list_plans,
            commands::save_plan,
            commands::export_plan,
            commands::apply_plan,
            commands::rename_mod,
            commands::reassign_mod,
            commands::set_auto_enable,
            commands::set_warn_multiple_mods,
            commands::read_log,
            commands::list_presets,
            commands::preview_preset,
            commands::save_preset,
            commands::apply_preset,
            commands::delete_preset,
            commands::list_passwords,
            commands::add_password,
            commands::remove_password,
            commands::list_categories,
            commands::create_category,
            commands::rename_category,
            commands::delete_category,
            commands::move_category,
            commands::set_mod_category,
            commands::list_category_mods,
            commands::list_all_mods,
            commands::list_mod_index,
            commands::list_tags,
            commands::edit_tags,
            commands::list_uncategorized_mods,
            commands::set_theme,
            commands::set_character_category_name,
            commands::choose_game_exe,
            commands::get_game_status,
            commands::launch_game,
            commands::launch_game_native,
            commands::launch_official_launcher,
            commands::inspect_3dmigoto_dir,
            commands::import_3dmigoto_dir,
            commands::get_mod_keys,
            commands::scan_library_keys,
            commands::edit_key_alias,
            commands::quick_index,
            commands::quick_preview,
            commands::set_mod_custom_cover,
            commands::get_active_conflicts,
            commands::get_active_variable_conflicts,
            commands::open_mod_folder,
            commands::open_path_in_explorer,
            commands::trigger_refresh_game,
            commands::get_mod_images,
            commands::set_mod_cover_from_internal,
            commands::reset_mod_cover,
            commands::get_mod_cover_image,
            commands::rescan_library,
            commands::clean_cache,
            commands::get_diagnostic_status,
            commands::get_diagnostics_center,
            commands::get_settings_status,
            commands::repair_deployment,
            commands::open_webview2_download,
            commands::get_local_asset_version,
            commands::check_game_assets_update,
            commands::sync_game_assets,
            commands::get_character_image_data,
            commands::set_mod_note,
            commands::toggle_favorite_character,
            commands::toggle_favorite_mod,
            commands::reorder_mods,
            commands::auto_detect_game_exe,
            commands::init_migoto_workspace,
            commands::check_migoto_update,
            commands::check_xxmi_update,
            commands::get_core_package_status,
            commands::install_migoto_update,
            commands::install_core_package,
            commands::install_srmi_update,
            commands::install_gimi_update,
            commands::install_xxmi_update,
            commands::switch_to_managed_migoto,
            commands::migrate_mods_from_old_migoto,
            commands::set_work_mode,
            commands::set_injection_delay,
            commands::set_github_token,
            commands::set_github_mirror,
        ])
        .run(tauri::generate_context!())
        .unwrap_or_else(|error| tracing::error!("运行 Tauri 应用失败：{error}"));
}

#[cfg(test)]
mod tests {
    use super::reconcile_and_diff;

    #[test]
    fn reconcile_diff_detects_replace_same_count() {
        // 计数法会给 (0,0)：len 都是 2 —— 这正是被修复的 bug。
        use std::collections::HashSet;
        let before: HashSet<(String, String)> =
            [("A".into(), "m1".into()), ("A".into(), "m2".into())]
                .into_iter()
                .collect();
        let after: HashSet<(String, String)> =
            [("A".into(), "m1".into()), ("B".into(), "m2".into())]
                .into_iter()
                .collect();
        assert_eq!(after.difference(&before).count(), 1);
        assert_eq!(before.difference(&after).count(), 1);
        assert_eq!(before.len(), after.len());
    }

    #[test]
    fn index_only_reconciliation_tracks_external_changes_without_deploying() {
        let tmp = tempfile::tempdir().unwrap();
        let lib = liquimod_core::library::Library::init(tmp.path()).unwrap();
        let sources = tempfile::tempdir().unwrap();
        let mods = tempfile::tempdir().unwrap();
        let external = sources.path().join("npc/Summer");
        std::fs::create_dir_all(external.join("01_Default")).unwrap();
        std::fs::write(external.join("mod.ini"), b"ext").unwrap();
        std::fs::create_dir_all(lib.layout.mod_dir("npc", "Winter")).unwrap();
        let roots = [sources.path().to_path_buf()];
        let scan = || {
            super::reconcile_and_diff_with_sources(&lib, Some(mods.path()), &roots, false).unwrap()
        };
        assert_eq!(scan(), (2, 0));
        let entry = lib.db.find_mod("npc", "Summer").unwrap().unwrap();
        assert_eq!(entry.active_variant.as_deref(), Some("01_Default"));
        assert_eq!(
            entry.category_id,
            lib.db.category_id_by_kind("npc").unwrap()
        );
        let manual = lib.db.create_category("user").unwrap();
        lib.db.set_mod_category(entry.id, Some(manual)).unwrap();
        lib.db.set_enabled(entry.id, true).unwrap();
        let revision = lib.db.migration_revision().unwrap();
        assert_eq!(scan(), (0, 0));
        assert_eq!(lib.db.migration_revision().unwrap(), revision);
        std::fs::write(external.join("mod.ini"), b"updated").unwrap();
        assert_eq!(scan(), (0, 0));
        let updated = lib.db.get_mod(entry.id).unwrap();
        assert_eq!(updated.size_bytes, 7);
        assert_eq!(updated.category_id, Some(manual));
        std::fs::rename(&external, sources.path().join("offline.tmp")).unwrap();
        assert_eq!(
            super::reconcile_and_diff_with_deploy(&lib, Some(mods.path()), false).unwrap(),
            (0, 0)
        );
        assert_eq!(lib.db.get_mod(entry.id).unwrap(), updated);
        assert_eq!(std::fs::read_dir(mods.path()).unwrap().count(), 0);
        assert!(!lib.layout.runtime_root().exists());
    }

    #[test]
    fn reconcile_and_diff_reports_rename_as_add_remove() {
        // 模拟一个防抖窗口内的 删除+重建：同一 (character,name) 位置换成新名字，
        // 数量不变但集合差集应报告 (1,1)，而不是旧计数法的 (0,0)。
        let tmp = tempfile::tempdir().unwrap();
        let lib = liquimod_core::library::Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), b"x").unwrap();
        lib.add_folder(src.path(), "A", "m1").unwrap();
        assert_eq!(reconcile_and_diff(&lib, None).unwrap(), (0, 0));

        std::fs::remove_dir_all(lib.layout.mod_dir("A", "m1")).unwrap();
        std::fs::create_dir_all(lib.layout.mod_dir("A", "m2")).unwrap();
        std::fs::write(lib.layout.mod_dir("A", "m2").join("mod.ini"), b"x").unwrap();

        let (added, removed) = reconcile_and_diff(&lib, None).unwrap();
        assert_eq!((added, removed), (1, 1));
    }

    #[test]
    fn reconcile_and_diff_cleans_orphan_link_with_mods_dir() {
        // 传入 mods_dir 时应走 reconcile 分支（清孤儿链接），不报错。
        let tmp = tempfile::tempdir().unwrap();
        let lib = liquimod_core::library::Library::init(tmp.path()).unwrap();
        let src = tempfile::tempdir().unwrap();
        std::fs::write(src.path().join("mod.ini"), b"x").unwrap();
        lib.add_folder(src.path(), "A", "m1").unwrap();

        let mods = tempfile::tempdir().unwrap();
        assert_eq!(reconcile_and_diff(&lib, Some(mods.path())).unwrap(), (0, 0));
    }
}
