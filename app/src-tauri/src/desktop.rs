//! 桌面入口只操作应用窗口。按键不发送给游戏，托盘或快捷键失败时保留主窗口。
use crate::state::{lock_mutex, AppState};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

const TRAY: &str = "liquimod-desktop";
const QUICK: &str = "quick";

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopOptions {
    pub close_to_tray: bool,
    pub shortcut: Option<String>,
}

#[derive(Default, Clone, Serialize)]
pub struct DesktopStatus {
    active: DesktopOptions,
    warning: Option<String>,
}

#[derive(Default)]
pub(crate) struct Desktop {
    status: Mutex<DesktopStatus>,
    window: Mutex<()>,
}

fn validate(shortcut: &str) -> Result<(), String> {
    match shortcut {
        "Ctrl+Alt+M" | "Ctrl+Alt+Q" | "Ctrl+Shift+Space" | "Alt+Shift+M" => Ok(()),
        _ => Err("请选择受支持的小窗快捷键".into()),
    }
}

fn register(app: &AppHandle, key: &str) -> Result<(), String> {
    validate(key)?;
    app.global_shortcut()
        .register(key)
        .map_err(|e| format!("{key} 注册失败，可能已被其他应用占用。{e}"))
}

fn create_tray(app: &AppHandle) -> Result<(), String> {
    let icon = app.default_window_icon().ok_or("缺少应用图标")?;
    build_tray(app, icon).map_err(|e| format!("无法创建系统托盘。{e}"))
}

fn build_tray(app: &AppHandle, icon: &tauri::image::Image<'_>) -> tauri::Result<()> {
    let main = MenuItem::with_id(app, "lm-show", "打开 LiquiMod", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "lm-quick", "打开置顶小窗", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let exit = MenuItem::with_id(app, "lm-exit", "退出 LiquiMod", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&main, &quick, &sep, &exit])?;
    TrayIconBuilder::with_id(TRAY)
        .icon(icon.clone())
        .tooltip("LiquiMod")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                reveal(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub(crate) fn menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    match event.id().as_ref() {
        "lm-show" => reveal(app),
        "lm-quick" => open_async(app, false),
        "lm-exit" => app.exit(0),
        _ => {}
    }
}

fn reveal(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

pub(crate) fn setup(app: &AppHandle, preferences: DesktopOptions) {
    let mut status = DesktopStatus::default();
    let mut warnings = Vec::new();
    if preferences.close_to_tray {
        match create_tray(app) {
            Ok(()) => status.active.close_to_tray = true,
            Err(e) => warnings.push(e),
        }
    }
    if let Some(key) = preferences.shortcut {
        match register(app, &key) {
            Ok(()) => status.active.shortcut = Some(key),
            Err(e) => warnings.push(e),
        }
    }
    if !warnings.is_empty() {
        let msg = warnings.join(" · ");
        tracing::warn!("desktop: {msg}");
        status.warning = Some(msg);
    }
    app.manage(Desktop {
        status: Mutex::new(status),
        ..Default::default()
    });
    // 上次从托盘退出时窗口可能是隐藏的。
    reveal(app);
}

pub(crate) fn close_main(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    if window.app_handle().tray_by_id(TRAY).is_some() && window.hide().is_ok() {
        api.prevent_close();
    } else if let Some(quick) = window.get_webview_window(QUICK) {
        let _ = quick.destroy();
    }
}

#[tauri::command]
pub async fn get_desktop_status(app: AppHandle) -> Result<DesktopStatus, String> {
    let state = app.state::<Desktop>();
    let status = lock_mutex(&state.status, "desktop")?.clone();
    Ok(status)
}

#[tauri::command]
pub async fn set_desktop_options(
    app: AppHandle,
    options: DesktopOptions,
) -> Result<DesktopStatus, String> {
    tauri::async_runtime::spawn_blocking(move || configure(&app, options))
        .await
        .map_err(|e| e.to_string())?
}

fn configure(app: &AppHandle, options: DesktopOptions) -> Result<DesktopStatus, String> {
    let desktop = app.state::<Desktop>();
    let mut status = lock_mutex(&desktop.status, "desktop")?;
    let old = &status.active;
    let shortcut_changed = options.shortcut != old.shortcut;
    let add_tray = options.close_to_tray && !old.close_to_tray;
    let register_key = options.shortcut.as_deref().filter(|_| shortcut_changed);
    if let Some(key) = register_key {
        register(app, key)?;
    }
    let save = || -> Result<(), String> {
        if add_tray {
            create_tray(app)?;
        }
        let state = app.state::<AppState>();
        let mut config = lock_mutex(&state.config, "config")?;
        let mut next = config.clone();
        next.desktop = options.clone();
        next.save_to(&state.config_path)
            .map_err(|e| format!("无法保存桌面设置。{e}"))?;
        *config = next;
        Ok(())
    };
    if let Err(e) = save() {
        if add_tray && app.remove_tray_by_id(TRAY).is_some() {
            reveal(app);
        }
        if let Some(key) = register_key {
            let _ = app.global_shortcut().unregister(key);
        }
        return Err(e);
    }
    if !options.close_to_tray && old.close_to_tray {
        reveal(app);
        app.remove_tray_by_id(TRAY);
    }
    let warning = old
        .shortcut
        .as_deref()
        .filter(|_| shortcut_changed)
        .and_then(|key| {
            app.global_shortcut()
                .unregister(key)
                .err()
                .map(|_| format!("旧快捷键 {key} 释放失败，请重启应用"))
        });
    *status = DesktopStatus {
        active: options,
        warning,
    };
    Ok(status.clone())
}

pub(crate) fn on_shortcut(app: &AppHandle, key: &tauri_plugin_global_shortcut::Shortcut) {
    let Some(state) = app.try_state::<Desktop>() else {
        return;
    };
    let active = state.status.try_lock().is_ok_and(|s| {
        s.active.shortcut.as_deref().is_some_and(|k| {
            k.parse::<tauri_plugin_global_shortcut::Shortcut>()
                .as_ref()
                .ok()
                == Some(key)
        })
    });
    if active {
        open_async(app, true);
    }
}

fn open_async(app: &AppHandle, toggle: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = open(&app, toggle) {
            reveal(&app);
            let _ = app.emit("liquimod-toast", error);
        }
    });
}

#[tauri::command]
pub async fn open_quick_window(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open(&app, false))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    reveal(&app);
}

fn open(app: &AppHandle, toggle: bool) -> Result<(), String> {
    let desktop = app.state::<Desktop>();
    let Ok(_guard) = desktop.window.try_lock() else {
        return Ok(());
    };
    let window = if let Some(window) = app.get_webview_window(QUICK) {
        if toggle && window.is_visible().unwrap_or(false) {
            return window.hide().map_err(|e| e.to_string());
        }
        window
    } else {
        WebviewWindowBuilder::new(app, QUICK, WebviewUrl::App("quick".into()))
            .title("LiquiMod · 置顶小窗")
            .inner_size(398., 564.)
            .min_inner_size(328., 390.)
            .always_on_top(true)
            .skip_taskbar(true)
            .decorations(false)
            .maximizable(false)
            .visible(false)
            .disable_drag_drop_handler()
            .build()
            .map_err(|e| format!("小窗打开失败。{e}"))?
    };
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|e| e.to_string())?;
    let _ = window.emit("quick-focused", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn optional_by_default_and_never_bind_reload() {
        assert_eq!(
            serde_json::from_str::<DesktopOptions>("{}").unwrap(),
            DesktopOptions {
                close_to_tray: false,
                shortcut: None
            }
        );
        for key in ["F10", "Alt+F4", "Ctrl+Alt+F10", "M", ""] {
            assert!(validate(key).is_err());
        }
        for key in [
            "Ctrl+Alt+M",
            "Ctrl+Alt+Q",
            "Ctrl+Shift+Space",
            "Alt+Shift+M",
        ] {
            assert!(validate(key).is_ok());
            assert!(key
                .parse::<tauri_plugin_global_shortcut::Shortcut>()
                .is_ok());
        }
    }
}
