use super::*;
use liquimod_core::db::tags::{Tag, TagEdit};

fn apply(
    config: &Mutex<Config>,
    library: &Mutex<Library>,
    context: &LibraryIdentity,
    edit: Option<TagEdit>,
) -> Result<Vec<Tag>, String> {
    let cfg = lock_mutex(config, "config")?;
    let lib = lock_mutex(library, "library")?;
    if !context.matches(&cfg) || cfg.library_root != lib.layout.root {
        return Err("游戏或仓库已切换，请重新打开标签".into());
    }
    drop(cfg);
    // 与备注和喜爱相同，标签只写 SQLite，不触碰来源、运行目录或部署。
    match edit {
        Some(edit) => lib.db.edit_tags(edit),
        None => lib.db.list_tags(),
    }
    .map_err(|error| match error {
        LiquiModError::Tag(message) => message.to_owned(),
        other => {
            tracing::warn!("tag database operation failed: {other}");
            "无法读写标签，请检查仓库后重试".into()
        }
    })
}

async fn run(
    state: &AppState,
    context: LibraryIdentity,
    edit: Option<TagEdit>,
) -> Result<Vec<Tag>, String> {
    let config = state.config.clone();
    let library = state.library.clone();
    tauri::async_runtime::spawn_blocking(move || apply(&config, &library, &context, edit))
        .await
        .map_err(|e| format!("标签操作失败：{e}"))?
}

#[tauri::command]
pub async fn list_tags(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
) -> Result<Vec<Tag>, String> {
    run(state.inner(), context, None).await
}

#[tauri::command]
pub async fn edit_tags(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    edit: TagEdit,
) -> Result<Vec<Tag>, String> {
    run(state.inner(), context, Some(edit)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_library_is_checked_even_when_mod_ids_overlap() {
        let (temp, state) = crate::commands::tests::app_state_for_game_guard();
        let mut identity = LibraryIdentity {
            game: "genshin".into(),
            library_root: temp.path().display().to_string(),
        };
        let create = |ctx: &LibraryIdentity| {
            apply(
                &state.config,
                &state.library,
                ctx,
                Some(TagEdit::Create {
                    name: "常用".into(),
                }),
            )
        };
        assert!(create(&identity).unwrap_err().contains("切换"));
        identity.game = "hsr".into();
        let path = std::mem::take(&mut identity.library_root);
        assert!(create(&identity).unwrap_err().contains("切换"));
        identity.library_root = path;
        assert!(apply(&state.config, &state.library, &identity, None)
            .unwrap()
            .is_empty());
        state.game_running.store(true, Ordering::Relaxed);
        assert_eq!(create(&identity).unwrap()[0].name, "常用");
        let lib = state.library.lock().unwrap();
        assert!(lib.db.pending_ops().unwrap().is_empty());
        assert!(lib.list().unwrap().is_empty());
    }
}
