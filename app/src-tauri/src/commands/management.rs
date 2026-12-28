use super::*;
use liquimod_core::db::groups::{GroupEdit, ModGroup, ModRef};
use liquimod_core::models::ModEntry;
use liquimod_core::recycle::BinItem;
use serde::Deserialize;

/// 由安装或读取列表时生成。撤销安装与延迟确认都不能只凭可复用的行号操作。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RemoveTarget {
    library_root: String,
    entry: ModRef,
    storage_kind: String,
}

impl RemoveTarget {
    pub(super) fn new(lib: &Library, m: &ModEntry) -> Self {
        Self {
            library_root: lib.layout.root.display().to_string(),
            entry: m.into(),
            storage_kind: m.storage_kind.as_str().to_owned(),
        }
    }

    fn check(&self, lib: &Library, id: i64) -> Result<(), String> {
        let current = lib.db.get_mod(id).map_err(|e| e.to_string())?;
        if Self::new(lib, &current) != *self {
            return Err("仓库或 Mod 信息已变化，请重新选择".into());
        }
        Ok(())
    }
}

/// 只读和元数据操作按上下文验证。文件变更与游戏启动、切换互斥，进入工作线程后再次检查。
pub(super) async fn in_library<T, F>(
    state: &AppState,
    context: Option<LibraryIdentity>,
    stopped: Option<&'static str>,
    run: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&Library, &Config) -> Result<T, String> + Send + 'static,
{
    let guard = if let Some(op) = stopped {
        ensure_game_stopped(state, op)?;
        Some(LaunchExclusiveGuard::acquire(state, op)?)
    } else {
        None
    };
    let (config, library, running) = (
        state.config.clone(),
        state.library.clone(),
        state.game_running.clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let cfg = lock_mutex(&config, "config")?.clone();
        let lib = lock_mutex(&library, "library")?;
        if lib.layout.root != cfg.library_root || context.as_ref().is_some_and(|c| !c.matches(&cfg))
        {
            return Err("游戏或仓库已切换，请重新打开".into());
        }
        if stopped.is_some() && running.load(Ordering::Acquire) {
            return Err("请退出游戏后重试".into());
        }
        run(&lib, &cfg)
    })
    .await
    .map_err(|e| format!("仓库操作失败：{e}"))?
}

#[tauri::command]
pub async fn uninstall_mod(
    state: tauri::State<'_, AppState>,
    id: i64,
    target: RemoveTarget,
) -> Result<(), String> {
    in_library(&state, None, Some("卸载 Mod"), move |lib, cfg| {
        target.check(lib, id)?;
        remove_entry(lib, cfg.mods_dir.as_deref(), id)
    })
    .await
}

#[tauri::command]
pub async fn list_recycled(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
) -> Result<Vec<BinItem>, String> {
    in_library(&state, Some(context), None, |lib, _| {
        lib.list_bin().map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn restore_recycled(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    token: String,
) -> Result<(), String> {
    in_library(&state, Some(context), Some("恢复 Mod"), move |lib, _| {
        lib.restore_mod(&token).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn purge_recycled(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    token: String,
    name: String,
) -> Result<(), String> {
    in_library(
        &state,
        Some(context),
        Some("永久删除 Mod"),
        move |lib, _| lib.purge_mod(&token, &name).map_err(|e| e.to_string()),
    )
    .await
}

#[tauri::command]
pub async fn list_mod_groups(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
) -> Result<Vec<ModGroup>, String> {
    in_library(&state, Some(context), None, |lib, _| {
        lib.db.list_groups().map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn edit_mod_group(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    edit: GroupEdit,
) -> Result<Vec<ModGroup>, String> {
    in_library(&state, Some(context), None, move |lib, _| {
        lib.db.edit_group(edit).map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn review_library(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
) -> Result<liquimod_core::tidy::TidyReport, String> {
    // 只复制元数据。目录分析耗时较长，不能一直占用库锁。
    let (layout, rows, game) = in_library(&state, Some(context), None, |lib, cfg| {
        Ok((
            lib.layout.clone(),
            lib.list().map_err(|e| e.to_string())?,
            cfg.active_game.clone(),
        ))
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        liquimod_core::tidy::review(&layout, &rows, games::adapter(&game))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn apply_placement(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    change: liquimod_core::tidy::Placement,
) -> Result<(), String> {
    in_library(
        &state,
        Some(context),
        Some("整理 Mod"),
        move |lib, cfg| {
            liquimod_core::tidy::apply(lib, games::adapter(&cfg.active_game), &change)
                .map_err(|e| e.to_string())
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delayed_uninstall_cannot_target_another_library_or_renamed_mod() {
        let root = tempfile::tempdir().unwrap();
        let lib = Library::init(root.path()).unwrap();
        let other = tempfile::tempdir().unwrap();
        let id = lib.db.upsert_mod("A", "F", "mods/A/F").unwrap();
        let target = RemoveTarget::new(&lib, &lib.db.get_mod(id).unwrap());
        target.check(&lib, id).unwrap();
        let another = Library::init(other.path()).unwrap();
        another.db.upsert_mod("A", "F", "mods/A/F").unwrap();
        assert!(target.check(&another, id).is_err());
        lib.db.rename_mod(id, "G", "mods/A/G").unwrap();
        assert!(target.check(&lib, id).is_err());
    }

    #[test]
    fn stops_mutations_on_running_game_and_rejects_stale_context() {
        let (_tmp, state) = super::super::tests::app_state_for_game_guard();
        state.game_running.store(true, Ordering::Release);
        let run = |_: &Library, _: &Config| -> Result<(), String> { panic!("must not run") };
        assert!(
            tauri::async_runtime::block_on(in_library(&state, None, Some("恢复 Mod"), run))
                .is_err()
        );
        state.game_running.store(false, Ordering::Release);
        let stale = LibraryIdentity {
            game: "hsr".into(),
            library_root: "wrong".into(),
        };
        assert!(
            tauri::async_runtime::block_on(in_library(&state, Some(stale), None, run)).is_err()
        );
    }
}
