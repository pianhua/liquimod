use super::*;

#[tauri::command]
pub fn get_game_status(state: tauri::State<AppState>) -> GameStatusDto {
    GameStatusDto {
        running: state.game_running.load(Ordering::Relaxed),
    }
}

#[tauri::command]
pub async fn auto_detect_game_exe(
    state: tauri::State<'_, AppState>,
) -> Result<Option<String>, String> {
    let game_id = runtime_config(&state)?.active_game.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let found = liquimod_core::discovery::auto_detect_game_exe_for(&game_id);
        Ok(found.map(|p| p.display().to_string()))
    })
    .await
    .map_err(|e| format!("自动探测任务异常: {e}"))?
}

#[tauri::command]
pub async fn launch_game(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> Result<liquimod_core::launcher::LaunchResult, String> {
    let _launch_guard =
        LaunchExclusiveGuard::try_acquire(state.inner(), "已有模组启动任务正在进行，请稍候")?;
    let refresh = std::sync::Arc::clone(&state.refresh);
    ensure_game_stopped(state.inner(), "以模组模式启动游戏")?;
    let (game_path, work_mode, delay_ms, data_root, game_id, pin, process_names) = {
        let config = runtime_config(&state)?;
        let game_path = config
            .game_exe
            .clone()
            .ok_or_else(|| "未配置游戏主程序路径，请在设置中配置或点击自动探测".to_string())?;
        let work_mode = match config.work_mode.as_str() {
            "dev" => liquimod_core::d3d::MigotoWorkMode::Dev,
            _ => liquimod_core::d3d::MigotoWorkMode::Play,
        };
        (
            game_path,
            work_mode,
            config.injection_delay_ms,
            config.data_root(),
            config.active_game.clone(),
            current_launch_pin(&config)?,
            configured_game_process_names(&config),
        )
    };
    let Some(helper) = refresh_helper_path() else {
        return Err("未找到刷新 helper，无法启动注入游戏".to_string());
    };

    let task_result = tauri::async_runtime::spawn_blocking(move || {
        let process_refs: Vec<&str> = process_names.iter().map(String::as_str).collect();
        if is_game_running(&process_refs) {
            return Err("检测到游戏已运行，请退出游戏后再以模组模式启动".to_string());
        }
        // 普通权限 UI 先准备并同步托管运行时；提权 helper 只从钉扎 data-root
        // 解析运行时路径并执行 Hook 生命周期，不再在 helper 中接受任意 DLL 路径。
        liquimod_core::discovery::validate_game_entry(&game_path, &game_id)?;
        let game = games::adapter(&game_id);
        liquimod_core::migoto_sync::prepare_managed_runtime_for(
            &data_root, &game_path, work_mode, delay_ms, game,
        )
        .map_err(|e| format!("准备 XXMI/{} 运行时失败：{e}", game.core_package_name()))?;
        let mut client = {
            let mut guard = lock_mutex(&refresh, "refresh")?;
            if guard.as_ref().is_some_and(|client| client.pin() != &pin) {
                // 配置中的游戏路径或数据根目录已经变化；旧 helper 的 argv 钉扎不能复用。
                *guard = None;
            }
            guard.take()
        };
        if client.is_none() {
            client = Some(
                RefreshClient::connect_or_launch(&helper, pin.clone())
                    .map_err(|e| format!("刷新 helper 启动失败：{e}"))?,
            );
        }
        let mut client = client.ok_or_else(|| "刷新 helper 连接未建立".to_string())?;
        let mut stage_error = None;
        let result = client.launch_game(&mut |stage| {
            tracing::info!(stage, "mod launch progress");
            if let Err(error) = app.emit("launch-progress", stage) {
                stage_error = Some(error.to_string());
            }
        });
        if result.is_ok() {
            let mut guard = lock_mutex(&refresh, "refresh")?;
            if guard.is_none() {
                *guard = Some(client);
            }
        }
        if let Some(error) = stage_error {
            return Err(format!("发送启动进度失败：{error}"));
        }
        result.map_err(|error| error.to_string())
    })
    .await;
    // 互斥守卫在函数返回（含业务错误、JoinError 与 panic 展开）时自动释放，
    // 避免 worker 异常让本次应用生命周期内的启动/F10 永久停在 busy 状态。
    let result = task_result.map_err(|error| format!("模组启动任务异常：{error}"))?;
    if result.is_err() {
        *lock_mutex(&state.refresh, "refresh")? = None;
    }
    result
}

#[tauri::command]
pub async fn launch_game_native(
    state: tauri::State<'_, AppState>,
) -> Result<liquimod_core::launcher::LaunchResult, String> {
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "原版启动游戏")?;
    ensure_game_stopped(&state, "原版启动游戏")?;
    let (game_id, game_path, process_names) = {
        let config = runtime_config(&state)?;
        let game_path = config
            .game_exe
            .clone()
            .ok_or_else(|| "未配置游戏主程序，请在设置中选择或自动探测。".to_string())?;
        (
            config.active_game.clone(),
            game_path,
            configured_game_process_names(&config),
        )
    };
    tauri::async_runtime::spawn_blocking(move || {
        liquimod_core::discovery::validate_game_entry(&game_path, &game_id)?;
        let refs = process_names.iter().map(String::as_str).collect::<Vec<_>>();
        if is_game_running(&refs) {
            return Err("检测到游戏已运行，请勿重复启动。".to_owned());
        }
        liquimod_core::launcher::launch_native_game(&game_path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("原版启动任务失败：{e}"))?
}

#[tauri::command]
pub async fn launch_official_launcher(
    state: tauri::State<'_, AppState>,
) -> Result<liquimod_core::launcher::LaunchResult, String> {
    let _launch_guard = LaunchExclusiveGuard::acquire(state.inner(), "打开官方启动器")?;
    let (game_exe, game_id) = {
        let config = runtime_config(&state)?;
        (config.game_exe.clone(), config.active_game.clone())
    };
    tauri::async_runtime::spawn_blocking(move || {
        let launcher = game_exe
            .as_deref()
            .filter(|p| liquimod_core::discovery::validate_game_entry(p, &game_id).is_ok())
            .and_then(liquimod_core::discovery::find_launcher_from_game_exe)
            .or_else(|| liquimod_core::discovery::auto_detect_official_launcher_for(&game_id))
            .ok_or_else(|| {
                format!(
                    "未找到《{}》的官方启动器，请核对游戏目录。",
                    games::adapter(&game_id).display_name()
                )
            })?;
        liquimod_core::launcher::launch_official_launcher(&launcher).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("打开官方启动器失败：{e}"))?
}

#[tauri::command]
pub async fn trigger_refresh_game(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let refresh = std::sync::Arc::clone(&state.refresh);
    let (process_names, pin, fallback_process) = {
        let config = runtime_config(&state)?;
        let pin = current_launch_pin(&config)?;
        let fallback = games::adapter(&config.active_game).default_target_hint();
        let names = if config.active_game == "wuwa" {
            if pin
                .game_exe
                .as_deref()
                .and_then(liquimod_core::discovery::wuwa_client_path)
                .is_none()
            {
                return Err("请先选择鸣潮游戏程序以核对热重载目标。".to_owned());
            }
            vec![liquimod_core::discovery::WUWA_CLIENT.to_owned()]
        } else {
            configured_game_process_names(&config)
        };
        (names, pin, fallback.to_string())
    };
    if state
        .launch_in_progress
        .load(std::sync::atomic::Ordering::Acquire)
    {
        return Err("模组启动正在进行，暂时不能发送 F10".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let process_name_refs = process_names.iter().map(String::as_str).collect::<Vec<_>>();
        if !is_game_running(&process_name_refs) {
            return Err("未检测到游戏进程，无法发送 F10".to_string());
        }
        let process_name = process_names
            .iter()
            .find(|name| is_game_running(&[name.as_str()]))
            .map(String::as_str)
            .unwrap_or(fallback_process.as_str());
        tracing::info!(process = %process_name, "F10 refresh command requested");
        let result = send_refresh_game(&refresh, process_name, pin);
        match &result {
            Ok(()) => tracing::info!(process = %process_name, "F10 refresh command completed"),
            Err(error) => tracing::warn!(process = %process_name, error = %error, "F10 refresh command failed"),
        }
        result
    })
    .await
    .map_err(|e| format!("刷新任务失败：{e}"))?
}
