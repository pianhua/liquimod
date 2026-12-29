use super::*;
use liquimod_core::db::groups::ModRef;
use liquimod_core::db::keys::{scan_key_sources, KeyAlias, KeyReport, NamedKey};

#[tauri::command]
pub async fn get_mod_keys(
    state: tauri::State<'_, AppState>,
    id: i64,
) -> Result<Vec<NamedKey>, String> {
    let source = management::in_library(&state, None, None, move |lib, _| {
        let m = lib.db.get_mod(id).map_err(|e| e.to_string())?;
        lib.key_source(&m).map_err(|e| e.to_string())
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || source.read().0)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn scan_library_keys(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
) -> Result<KeyReport, String> {
    let sources = management::in_library(&state, Some(context), None, |lib, _| {
        lib.key_sources().map_err(|e| e.to_string())
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || scan_key_sources(&sources))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn edit_key_alias(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    target: ModRef,
    item: KeyAlias,
) -> Result<(), String> {
    management::in_library(&state, Some(context), None, move |lib, _| {
        lib.edit_key_alias(&target, item).map_err(|e| e.to_string())
    })
    .await
}
