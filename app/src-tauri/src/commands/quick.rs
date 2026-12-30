//! 小窗只接收筛选所需字段。预览按选中项查询，批量索引不读图片。
use super::*;
use liquimod_core::db::groups::ModRef;
use liquimod_core::db::tags::Tag;
use liquimod_core::models::ModEntry;

#[derive(Serialize)]
pub struct QuickIndex {
    game: String,
    library_root: String,
    display_name: String,
    theme: String,
    appearance: Appearance,
    configured: bool,
    warn_multiple: bool,
    running: bool,
    mods: Vec<QuickMod>,
    tags: Vec<Tag>,
}

#[derive(Serialize)]
struct QuickMod {
    #[serde(flatten)]
    entry: ModRef,
    label: String,
    enabled: bool,
    is_favorite: bool,
    source_available: bool,
}

fn available(root: &Path, m: &ModEntry) -> bool {
    match m.storage_kind {
        ModStorageKind::Managed => root.join(&m.rel_path).is_dir(),
        ModStorageKind::External => m
            .source_path
            .as_ref()
            .is_some_and(|p| Path::new(p).is_dir()),
    }
}

#[tauri::command]
pub async fn quick_index(state: tauri::State<'_, AppState>) -> Result<QuickIndex, String> {
    let (mut out, rows) = management::in_library(&state, None, None, |lib, cfg| {
        let info = QuickIndex {
            game: cfg.active_game.clone(),
            library_root: cfg.library_root.display().to_string(),
            display_name: games::adapter(&cfg.active_game).display_name().into(),
            theme: cfg.theme.clone(),
            appearance: cfg.appearance,
            configured: cfg.mods_dir.is_some(),
            warn_multiple: cfg.warn_multiple_mods,
            running: false,
            mods: Vec::new(),
            tags: lib.db.list_tags().map_err(|e| e.to_string())?,
        };
        Ok((info, lib.db.list_mods().map_err(|e| e.to_string())?))
    })
    .await?;
    let running = state.game_running.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let adapter = games::adapter(&out.game);
        let names = adapter
            .characters()
            .iter()
            .map(|c| (c.internal_name.clone(), c.display_name.clone()))
            .chain(
                adapter
                    .weapons()
                    .iter()
                    .map(|w| (w.internal_name.clone(), w.display_name.clone())),
            )
            .collect::<std::collections::HashMap<_, _>>();
        out.mods = rows
            .iter()
            .map(|m| QuickMod {
                entry: m.into(),
                label: names.get(&m.character).unwrap_or(&m.character).clone(),
                enabled: m.enabled,
                is_favorite: m.is_favorite,
                source_available: available(Path::new(&out.library_root), m),
            })
            .collect();
        out.running = running.load(Ordering::Acquire);
        out
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn quick_preview(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    target: ModRef,
) -> Result<Option<String>, String> {
    let (root, dir, m) = management::in_library(&state, Some(context), None, move |lib, _| {
        let entry = target.check(&lib.db).map_err(|e| e.to_string())?;
        let dir = lib.entry_source_dir(&entry).map_err(|e| e.to_string())?;
        Ok((lib.layout.root.clone(), dir, entry))
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        thumb_data_url(&root, &dir, m.id, m.cover_image.as_deref())
    })
    .await
    .map_err(|e| e.to_string())
}
