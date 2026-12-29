use super::*;
use liquimod_core::db::groups::ModRef;
use liquimod_core::db::keys::{KeyAlias, NamedKey};

#[derive(Serialize)]
pub struct KeyRow {
    entry: ModRef,
    enabled: bool,
    keys: Vec<NamedKey>,
}

#[derive(Serialize)]
pub struct KeyReport {
    rows: Vec<KeyRow>,
    checked: usize,
    partial: usize,
    truncated: bool,
}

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
        lib.db
            .list_mods()
            .map_err(|e| e.to_string())?
            .iter()
            .map(|m| lib.key_source(m).map_err(|e| e.to_string()))
            .collect::<Result<Vec<_>, _>>()
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut rows = Vec::new();
        let (mut checked, mut partial, mut count) = (0, 0, 0);
        let mut truncated = false;
        for source in sources {
            let (keys, incomplete) = source.read();
            if count + keys.len() > 12000 {
                truncated = true;
                break;
            }
            count += keys.len();
            checked += 1;
            partial += usize::from(incomplete);
            if !keys.is_empty() {
                rows.push(KeyRow {
                    entry: (&source.entry).into(),
                    enabled: source.entry.enabled,
                    keys,
                });
            }
        }
        KeyReport {
            rows,
            checked,
            partial,
            truncated,
        }
    })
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
