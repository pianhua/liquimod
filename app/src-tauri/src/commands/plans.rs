use super::management::in_library;
use super::*;
use liquimod_core::db::groups::ModRef;
use liquimod_core::db::plans::{Plan, PlanEdit};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn list_plans(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
) -> Result<Vec<Plan>, String> {
    in_library(&state, Some(context), None, |lib, _| {
        lib.db.list_plans().map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn save_plan(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    edit: PlanEdit,
) -> Result<Vec<Plan>, String> {
    in_library(&state, Some(context), None, move |lib, _| {
        lib.db.save_plan(edit).map_err(|e| e.to_string())?;
        lib.db.list_plans().map_err(|e| e.to_string())
    })
    .await
}

#[tauri::command]
pub async fn export_plan(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    plan: Plan,
) -> Result<bool, String> {
    let bytes = in_library(&state, Some(context), None, move |lib, cfg| {
        lib.db
            .export_plan(&cfg.active_game, &plan)
            .map_err(|e| e.to_string())
    })
    .await?;
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("LiquiMod 预设", &["json"])
            .set_file_name("LiquiMod-preset.json")
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|_| "请选择本地 JSON 文件")?;
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            return Err("请以 .json 格式保存预设".into());
        }
        let mut out = std::fs::File::create_new(path)
            .map_err(|_| "请选择可写入的新文件，导出不会覆盖原有文件")?;
        out.write_all(&bytes)
            .and_then(|_| out.sync_all())
            .map_err(|_| "写入预设失败，请检查磁盘空间")?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlanAction {
    Apply { plan: Plan, members: Vec<ModRef> },
    DisableAll { backup: Option<String> },
}

fn same_mods(mut expected: Vec<ModRef>, mut current: Vec<ModRef>) -> Result<(), String> {
    current.sort_by_key(|m| m.id);
    expected.sort_by_key(|m| m.id);
    if current != expected {
        return Err("启用状态或预设内容已变化，请重新核对".into());
    }
    Ok(())
}

fn apply_checked(
    lib: &Library,
    dir: Option<&Path>,
    action: PlanAction,
    enabled: Vec<ModRef>,
) -> Result<ApplyResultDto, String> {
    let dir = dir.ok_or("请先配置 Mods 目录")?;
    let rows = lib.list().map_err(|e| e.to_string())?;
    same_mods(
        enabled.clone(),
        rows.iter()
            .filter(|m| m.enabled)
            .map(ModRef::from)
            .collect(),
    )?;
    match action {
        PlanAction::Apply { plan, members } => {
            if !lib
                .db
                .list_plans()
                .map_err(|e| e.to_string())?
                .contains(&plan)
            {
                return Err("预设已变化，请重新核对".into());
            }
            same_mods(
                members,
                rows.iter()
                    .filter(|m| plan.mod_ids.binary_search(&m.id).is_ok())
                    .map(ModRef::from)
                    .collect(),
            )?;
            apply_preset_by_id(lib, Some(dir), plan.id)
        }
        PlanAction::DisableAll { backup } => {
            if enabled.is_empty() {
                return Err("没有已启用的 Mod".into());
            }
            if let Some(name) = backup {
                lib.db
                    .save_plan(PlanEdit {
                        original: None,
                        name,
                        note: "全部停用前的启用清单".into(),
                        members: enabled,
                        keep_missing: vec![],
                    })
                    .map_err(|e| e.to_string())?;
            }
            let disabled =
                liquimod_core::preset::disable_all(lib, dir).map_err(|e| e.to_string())?;
            Ok(ApplyResultDto {
                enabled: 0,
                disabled,
            })
        }
    }
}

#[tauri::command]
pub async fn apply_plan(
    state: tauri::State<'_, AppState>,
    context: LibraryIdentity,
    action: PlanAction,
    enabled: Vec<ModRef>,
) -> Result<ApplyResultDto, String> {
    drop(runtime_config(&state)?);
    in_library(
        &state,
        Some(context),
        Some("应用预设"),
        move |lib, cfg| apply_checked(lib, cfg.mods_dir.as_deref(), action, enabled),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disable_all_checks_current_state_and_records_backup_before_undeploying() {
        let root = tempfile::tempdir().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::init(root.path()).unwrap();
        let a = lib.layout.mod_dir("A", "test");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::write(a.join("a.ini"), "x").unwrap();
        let m = lib.scan().unwrap().pop().unwrap();
        Deployer::new(&lib, dir.path()).enable(m.id).unwrap();
        let action = || PlanAction::DisableAll {
            backup: Some("backup".into()),
        };
        assert!(apply_checked(&lib, Some(dir.path()), action(), vec![]).is_err());
        assert!(lib.db.list_plans().unwrap().is_empty());
        let active = ModRef::from(&m);
        let result = apply_checked(&lib, Some(dir.path()), action(), vec![active.clone()]).unwrap();
        assert_eq!(result.disabled, 1);
        let plan = lib.db.list_plans().unwrap().pop().unwrap();
        assert_eq!(plan.mod_ids, vec![m.id]);
        let link = dir.path().join(Deployer::link_name(&m));
        assert!(!link.exists());
        apply_checked(
            &lib,
            Some(dir.path()),
            PlanAction::Apply {
                plan,
                members: vec![active],
            },
            vec![],
        )
        .unwrap();
        assert!(link.is_dir());
        assert!(lib.db.pending_ops().unwrap().is_empty());
        assert!(a.join("a.ini").is_file());
    }
}
